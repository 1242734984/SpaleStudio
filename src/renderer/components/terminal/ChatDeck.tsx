import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, ArrowRight, LayoutGrid, MessageSquareText, SquareArrowOutUpRight, SquareTerminal, Users, X } from 'lucide-react';
import type { TerminalSession } from '../../../shared/types';
import { AGENT_CLI_BY_ID } from '../../../shared/agent-clis';
import { useTerminalStore } from '../../stores/terminal-store';
import { useNotificationStore } from '../../stores/notification-store';
import { ContextMenu, type ContextMenuItem } from '../common/ContextMenu';
import { ChatSurfaces } from '../chat/ChatSurfaces';
import { OpenMark, openMarkKind } from '../layout/open-marks';
import { terminalArchiveId } from '../../lib/terminal-io';
import { subscribeTileConversations, tileTurnRunning, tileTurnWaiting, watchTileConversations } from '../../lib/tile-conversation';
import { motionIsReduced } from '../../lib/workspace-close-motion';
import { justGathered } from '../../lib/chat-deck-motion';
import { canChat, deckMembers, shownTab } from '../../lib/chat-deck-model';
import { allToTerminals, backToGrid, moveChatTab, pullOutOfChatTabs } from '../../lib/chat-deck';
import { answeringInRoom, useGroupChat, useRoomScope } from '../../lib/group-chat';
import { threadBusy } from '../../lib/group-chat-model';
import { TerminalPanel } from './TerminalPanel';
import './chat-deck.css';

const GroupChat = React.lazy(() => import('./GroupChat').then((module) => ({ default: module.GroupChat })));
const ROOM = ':room';


const LEAVE_MS = 170;
const SETTLE_MS = 200;
const OUT_PX = 30;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

type TabState = 'asking' | 'working' | 'done' | 'ended' | null;
const STATE_WORD: Record<Exclude<TabState, null>, string> = { asking: 'waiting for your answer', working: 'working', done: 'finished', ended: 'stopped' };

const archiveOf = (session: TerminalSession): string | undefined => terminalArchiveId(session.id) ?? session.archiveId;

function useTurns(members: readonly TerminalSession[], holds: typeof tileTurnRunning): ReadonlySet<string> {
  useEffect(() => { watchTileConversations(); }, []);
  const read = () => members.filter((m) => m.isActive !== false && holds(m.id, archiveOf(m), m.cliId ?? 'claude')).map((m) => m.id).join('\n');
  const snapshot = useSyncExternalStore(subscribeTileConversations, read, read);
  return useMemo(() => new Set(snapshot ? snapshot.split('\n') : []), [snapshot]);
}

export const ChatDeck: React.FC<{ onRequestNewTerminal: () => void }> = ({ onRequestNewTerminal }) => {
  const sessions = useTerminalStore((s) => s.sessions);
  const activeId = useTerminalStore((s) => s.activeId);
  const notifications = useNotificationStore((s) => s.notifications);
  const members = useMemo(() => deckMembers(sessions), [sessions]);
  const ids = useMemo(() => members.map((m) => m.id), [members]);
  const idsNow = useRef(ids);
  idsNow.current = ids;

  const last = useRef<string | null>(null);
  const shown = shownTab(ids, activeId, last.current);
  if (shown) last.current = shown;
  const shownSession = members.find((m) => m.id === shown);

  const scope = useRoomScope();
  const hasRoom = members.length > 1;
  const inRoom = useGroupChat((s) => !!s.shown[scope]) && hasRoom;
  const roomBusy = useGroupChat((s) => threadBusy(s.threads[s.current[scope] ?? '']));
  const [roomSeen, setRoomSeen] = useState(inRoom);
  useEffect(() => { if (inRoom) setRoomSeen(true); }, [inRoom]);
  const front = inRoom ? ROOM : shown;
  const activeWas = useRef(activeId);
  useEffect(() => {
    if (activeWas.current === activeId) return;
    activeWas.current = activeId;
    if (activeId && idsNow.current.includes(activeId)) useGroupChat.getState().show(scope, false);
  }, [activeId, scope]);

  const working = useTurns(members, tileTurnRunning);
  const waiting = useTurns(members, tileTurnWaiting);
  const asking = useMemo(() => new Set([...waiting, ...notifications.filter((n) => n.sessionId && n.prompt).map((n) => n.sessionId!)]), [notifications, waiting]);
  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
  const wasWorking = useRef<ReadonlySet<string>>(working);
  useEffect(() => {
    const finished = [...wasWorking.current].filter((id) => !working.has(id) && id !== front && idsNow.current.includes(id) && !(front === ROOM && answeringInRoom(scope, id)));
    wasWorking.current = working;
    if (finished.length) setDone((current) => new Set([...current, ...finished]));
  }, [working, front, scope]);
  useEffect(() => {
    setDone((current) => {
      const kept = [...current].filter((id) => id !== front && ids.includes(id));
      return kept.length === current.size ? current : new Set(kept);
    });
  }, [front, ids]);
  const stateOf = (session: TerminalSession): TabState => session.isActive === false ? 'ended'
    : asking.has(session.id) ? 'asking' : working.has(session.id) ? 'working' : done.has(session.id) ? 'done' : null;

  const [leaving, setLeaving] = useState<string | null>(null);
  const [direction, setDirection] = useState<'next' | 'previous' | undefined>(undefined);
  const was = useRef<string | null>(front);
  const leaveTimer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (was.current === front) return;
    const previous = was.current;
    was.current = front;
    window.clearTimeout(leaveTimer.current);
    const order = [ROOM, ...idsNow.current];
    if (!previous || !front || !order.includes(previous) || motionIsReduced()) { setLeaving(null); return; }
    setDirection(order.indexOf(front) > order.indexOf(previous) ? 'next' : 'previous');
    setLeaving(previous);
    leaveTimer.current = window.setTimeout(() => setLeaving(null), LEAVE_MS);
  }, [front]);
  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  const [arriving] = useState(justGathered);

  const root = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const glider = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const mark = glider.current, host = strip.current;
    if (!mark || !host) return;
    const tab = inRoom ? host.querySelector<HTMLElement>('[data-deck-room]') : shown ? host.querySelector<HTMLElement>(`[data-deck-tab="${CSS.escape(shown)}"]`) : null;
    if (!tab) { delete mark.dataset.on; return; }
    mark.style.transform = `translateX(${tab.offsetLeft}px)`;
    mark.style.width = `${tab.offsetWidth}px`;
    mark.dataset.on = 'true';
    if (tab.offsetLeft < host.scrollLeft || tab.offsetLeft + tab.offsetWidth > host.scrollLeft + host.clientWidth) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => { if (glider.current) glider.current.dataset.ready = 'true'; });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const show = useCallback((id: string, focus: 'chat' | 'tab' = 'chat') => {
    useGroupChat.getState().show(scope, id === ROOM);
    if (id !== ROOM) useTerminalStore.getState().setActive(id);
    window.requestAnimationFrame(() => {
      const host = root.current;
      if (!host) return;
      const target = focus === 'tab'
        ? host.querySelector<HTMLElement>(id === ROOM ? '[data-deck-room] [role="tab"]' : `[data-deck-tab="${CSS.escape(id)}"] [role="tab"]`)
        : host.querySelector<HTMLElement>('.cdk-slot.is-shown textarea:not(:disabled):not([readonly])');
      target?.focus({ preventScroll: true });
    });
  }, [scope]);

  const carried = useRef(false);
  const hasTabs = members.length > 0;
  useEffect(() => {
    const host = strip.current;
    if (!host) return undefined;
    interface Carry { id: string; tab: HTMLElement; tabs: HTMLElement[]; from: number; to: number; x: number; y: number; lefts: number[]; widths: number[]; live: boolean; out: boolean; pointer: number; box: DOMRect; copy: HTMLElement | null }
    let carry: Carry | null = null;
    const still = motionIsReduced();
    const place = (c: Carry) => {
      const width = c.widths[c.from];
      c.tabs.forEach((el, i) => {
        if (i === c.from) return;
        const shift = c.out ? (i > c.from ? -width : 0)
          : c.from < c.to && i > c.from && i <= c.to ? -width
            : c.from > c.to && i >= c.to && i < c.from ? width : 0;
        el.style.transition = still ? 'none' : `transform ${SETTLE_MS}ms ${EASE}`;
        el.style.transform = shift ? `translateX(${shift}px)` : '';
      });
    };
    const lift = (c: Carry) => {
      const copy = c.tab.cloneNode(true) as HTMLElement;
      copy.removeAttribute('data-deck-tab');
      copy.className = 'cdk-tab cdk-carry';
      copy.setAttribute('aria-hidden', 'true');
      Object.assign(copy.style, { left: `${c.box.left}px`, top: `${c.box.top}px`, width: `${c.box.width}px`, height: `${c.box.height}px`, transform: '', animation: 'none' });
      document.body.appendChild(copy);
      c.copy = copy;
      c.tab.style.visibility = 'hidden';
    };
    const land = (c: Carry) => { c.copy?.remove(); c.copy = null; c.tab.style.visibility = ''; };
    const clear = (c: Carry) => {
      land(c);
      c.tabs.forEach((el) => { el.style.transition = 'none'; el.style.transform = ''; });
      void host.offsetWidth;
      c.tabs.forEach((el) => { el.style.transition = ''; });
      c.tab.classList.remove('is-carried');
      host.classList.remove('is-carrying', 'is-pulling');
    };
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || carry) return;
      const target = event.target as HTMLElement;
      const tab = target.closest<HTMLElement>('[data-deck-tab]');
      if (!tab || target.closest('[data-deck-act]')) return;
      const tabs = Array.from(host.querySelectorAll<HTMLElement>('[data-deck-tab]'));
      const from = tabs.indexOf(tab);
      carry = { id: tab.dataset.deckTab!, tab, tabs, from, to: from, x: event.clientX, y: event.clientY,
        lefts: tabs.map((el) => el.offsetLeft), widths: tabs.map((el) => el.offsetWidth), live: false, out: false, pointer: event.pointerId,
        box: tab.getBoundingClientRect(), copy: null };
    };
    const onMove = (event: PointerEvent) => {
      const c = carry;
      if (!c || event.pointerId !== c.pointer) return;
      const dx = event.clientX - c.x, dy = event.clientY - c.y;
      if (!c.live) {
        if (Math.hypot(dx, dy) < 5) return;
        c.live = true;
        carried.current = true;
        try { c.tab.setPointerCapture(c.pointer); } catch { }
        c.tab.classList.add('is-carried');
        host.classList.add('is-carrying');
      }
      const bar = host.getBoundingClientRect();
      const out = event.clientY > bar.bottom + OUT_PX || event.clientY < bar.top - OUT_PX;
      if (out !== c.out) {
        c.out = out;
        host.classList.toggle('is-pulling', out);
        if (out) lift(c); else land(c);
      }
      c.tab.style.transition = 'none';
      c.tab.style.transform = `translateX(${dx}px)`;
      if (c.copy) c.copy.style.transform = `translate(${dx}px, ${dy}px)`;
      const middle = c.lefts[c.from] + c.widths[c.from] / 2 + dx;
      c.to = out ? c.from : c.tabs.filter((_, i) => i !== c.from && middle > c.lefts[i] + c.widths[i] / 2).length;
      place(c);
    };
    const onUp = (event: PointerEvent) => {
      const c = carry;
      if (!c || event.pointerId !== c.pointer) return;
      carry = null;
      if (!c.live) return;
      window.setTimeout(() => { carried.current = false; }, 0);
      try { c.tab.releasePointerCapture(c.pointer); } catch { }
      if (c.out) {
        clear(c);
        pullOutOfChatTabs(c.id, 'terminal');
        return;
      }
      if (c.to === c.from || still) { clear(c); if (c.to !== c.from) moveChatTab(c.id, c.to); return; }
      const landing = c.to > c.from ? c.lefts[c.to] + c.widths[c.to] - c.widths[c.from] : c.lefts[c.to];
      c.tab.style.transition = `transform ${SETTLE_MS}ms ${EASE}`;
      c.tab.style.transform = `translateX(${landing - c.lefts[c.from]}px)`;
      window.setTimeout(() => { clear(c); moveChatTab(c.id, c.to); }, SETTLE_MS);
    };
    const onCancel = (event: PointerEvent) => {
      const c = carry;
      if (!c || event.pointerId !== c.pointer) return;
      carry = null;
      if (!c.live) return;
      window.setTimeout(() => { carried.current = false; }, 0);
      clear(c);
    };
    host.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      host.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (carry) clear(carry);
    };
  }, [hasTabs]);

  const onStripKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || !front) return;
    const row = hasRoom ? [ROOM, ...ids] : ids;
    const at = row.indexOf(front);
    const to = event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? row.length - 1 : at;
    if (to === at || to < 0 || to >= row.length) return;
    event.preventDefault(); event.stopPropagation();
    show(row[to], 'tab');
  };

  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const menuAt = menu ? ids.indexOf(menu.id) : -1;
  const menuItems: ContextMenuItem[] = menu && menuAt >= 0 ? [
    { label: 'Back to its own tile', icon: <SquareArrowOutUpRight size={13} />, onClick: () => { pullOutOfChatTabs(menu.id); } },
    { label: 'Its own tile, as chat', icon: <MessageSquareText size={13} />, onClick: () => { pullOutOfChatTabs(menu.id, 'chat'); } },
    { divider: true },
    { label: 'Move left', icon: <ArrowLeft size={13} />, disabled: menuAt === 0, onClick: () => { moveChatTab(menu.id, menuAt - 1); } },
    { label: 'Move right', icon: <ArrowRight size={13} />, disabled: menuAt === ids.length - 1, onClick: () => { moveChatTab(menu.id, menuAt + 1); } },
    { divider: true },
    { label: 'Back to grid (all)', icon: <LayoutGrid size={13} />, onClick: () => { backToGrid(); } },
    { divider: true },
    { label: 'Close agent', icon: <X size={13} />, onClick: () => { useTerminalStore.getState().removeSession(menu.id); } },
  ] : [];

  if (!members.length) return <div className="cdk cdk--empty" data-chat-deck />;
  const chat = !!shownSession?.guiMode;
  return (
    <div ref={root} className={`cdk${arriving ? ' cdk--arriving' : ''}`} data-chat-deck>
      <div className="cdk-bar">
        <div ref={strip} className="cdk-tabs" role="tablist" aria-label="Chat tabs" onKeyDown={onStripKey}>
          <span ref={glider} className="cdk-glider" aria-hidden="true" />
          {hasRoom && (
            <div className={`cdk-tab cdk-tab--room${inRoom ? ' is-shown' : ''}${roomBusy ? ' is-working' : ''}`} data-deck-room style={{ ['--cdk-i' as string]: 0 }}>
              <button type="button" role="tab" className="cdk-tab-main" aria-selected={inRoom} tabIndex={inRoom ? 0 : -1}
                aria-label={`Group chat with all ${members.length} agents${roomBusy ? ', answering' : ''}`}
                title="Group chat: write once to every agent here, or to the ones you name"
                onClick={() => show(ROOM)}>
                <span className="cdk-tab-mark" aria-hidden="true"><Users size={14} /></span>
                <span className="cdk-tab-name">Group</span>
                {roomBusy && <i className="cdk-tab-state" aria-hidden="true" />}
              </button>
            </div>
          )}
          {members.map((member, at) => {
            const index = hasRoom ? at + 1 : at;
            const on = !inRoom && member.id === shown;
            const state = stateOf(member);
            const cli = member.cliId ? AGENT_CLI_BY_ID[member.cliId]?.name ?? member.cliId : '';
            return (
              <div key={member.id} className={`cdk-tab${on ? ' is-shown' : ''}${state ? ` is-${state}` : ''}`} data-deck-tab={member.id} style={{ ['--cdk-i' as string]: index }}
                onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, id: member.id }); }}>
                <button type="button" role="tab" className="cdk-tab-main" aria-selected={on} tabIndex={on ? 0 : -1}
                  aria-label={`${member.name}${cli ? `, ${cli}` : ''}${state ? `, ${STATE_WORD[state]}` : ''}`}
                  title={`${member.name}${cli ? ` · ${cli}` : ''}${state ? ` · ${STATE_WORD[state]}` : ''}\nDrag along the row to reorder, out of it for a tile of its own`}
                  onClick={() => { if (!carried.current) show(member.id); }}>
                  <span className="cdk-tab-mark" aria-hidden="true"><OpenMark kind={openMarkKind(member.cliId)} size={14} /></span>
                  <span className="cdk-tab-name">{member.name}</span>
                  {state && <i className="cdk-tab-state" aria-hidden="true" />}
                </button>
                <button type="button" className="cdk-tab-out" data-deck-act aria-label={`Give ${member.name} a tile of its own`} title="Back to its own tile"
                  onClick={() => { pullOutOfChatTabs(member.id); }}><SquareArrowOutUpRight size={12} aria-hidden="true" /></button>
              </div>
            );
          })}
        </div>
        <div className="cdk-tools">
          {!inRoom && shownSession && canChat(shownSession) && (
            <div className="terminal-view-switch" role="group" aria-label="Agent view" data-chat={chat ? 'true' : undefined}>
              <button type="button" aria-pressed={!chat} title={"Terminal: this tab's own terminal, in place\nDouble-click: every agent back to its terminal"} aria-label="Show as terminal"
                onClick={() => useTerminalStore.getState().setGuiMode(shownSession.id, false)} onDoubleClick={() => { allToTerminals(); }}><SquareTerminal size={13} aria-hidden="true" /></button>
              <button type="button" aria-pressed={chat} title={"Chat\nDouble-click: every tab as its chat"} aria-label="Show as chat"
                onClick={() => useTerminalStore.getState().setGuiMode(shownSession.id, true)}
                onDoubleClick={() => { for (const id of ids) useTerminalStore.getState().setGuiMode(id, true); }}><MessageSquareText size={13} aria-hidden="true" /></button>
            </div>
          )}
          <button type="button" className="cdk-back" title="Back to grid: every agent in a tile of its own again (Ctrl+Alt+C)" onClick={() => { backToGrid(); }}>
            <LayoutGrid size={13} aria-hidden="true" /><span>Back to grid</span>
          </button>
        </div>
      </div>
      <div className="cdk-body">
        {hasRoom && (
          <div className={`cdk-slot cdk-room${inRoom ? ' is-shown' : ''}${leaving === ROOM ? ' is-leaving' : ''}`} data-direction={direction}
            role="tabpanel" aria-label="Group chat" aria-hidden={inRoom ? undefined : true} {...(inRoom ? {} : { inert: '' } as object)}>
            {roomSeen && <React.Suspense fallback={null}><GroupChat members={members} visible={inRoom} onShowMember={show} /></React.Suspense>}
          </div>
        )}
        {members.map((member) => {
          const on = !inRoom && member.id === shown;
          return (
            <div key={member.id} className={`cdk-slot${on ? ' is-shown' : ''}${member.id === leaving ? ' is-leaving' : ''}`} data-direction={direction}
              role="tabpanel" aria-label={member.name} aria-hidden={on ? undefined : true} {...(on ? {} : { inert: '' } as object)}>
              <TerminalPanel session={member} embedded deck visible={on} onRequestNewTerminal={onRequestNewTerminal} />
            </div>
          );
        })}
        {!inRoom && shownSession && chat && <ChatSurfaces folder={shownSession.cwd || null} pulse={shownSession.id} />}
      </div>
      {menu && menuItems.length > 0 && <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />}
    </div>
  );
};
