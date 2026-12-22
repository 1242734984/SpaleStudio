import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert, CornerUpLeft, RotateCw, SquareArrowOutUpRight, Users } from 'lucide-react';
import type { TerminalSession } from '../../../shared/types';
import { renderMarkdown } from '../../lib/sanitize-html';
import { useThreadMarks } from '../../lib/chat-thread-marks';
import {
  addressees, completeMention, mentionAt, mentionChoices, roomMembers, threadBusy,
  type AgentEntry, type MentionChoice, type RoomEntry, type RoomMember, type YouEntry,
} from '../../lib/group-chat-model';
import { cliName, sayInRoom, sendAgain, stopAnswer, takeBack, useGroupChat, useRoomRows, useRoomScope } from '../../lib/group-chat';
import { followAgentScreen } from '../../lib/agent-screen';
import { useNotificationStore } from '../../stores/notification-store';
import { WorkBar } from '../chat/WorkBar';
import { doingNow } from '../chat/tool-runs';
import { LIVE_ID } from './tile-live';
import { tileChatItems, type HistoryMessage } from './tile-chat-items';
import { useLiveWork } from './use-live-work';
import { useTurnWaiting } from './use-turn-waiting';
import { OpenMark, openMarkKind } from '../layout/open-marks';
import { ThreadsPanel, ThreadsShell } from '../chat/ChatThreads';
import type { ThreadRow } from '../chat/chat-threads-model';
import { ChatComposer } from './chat-composer';
import { useTerminalStore } from '../../stores/terminal-store';
import { useSlashRows, type SlashAgent } from '../../lib/cli-slash-commands';
import { useSlashMenu } from '../chat/slash-menu';
import './agent-session-gui.css';
import '../chat/chat-pane.css';
import './group-chat.css';


const pinKey = (id: string): string => `group:${id}`;
const NOTHING_FOLDED: Record<string, true> = {};
const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const listed = (names: readonly string[]): string => names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

export interface GroupChatProps {
  members: readonly Pick<TerminalSession, 'id' | 'name' | 'cliId'>[];
  visible: boolean;
  onShowMember: (memberId: string) => void;
  scope?: string;
  unnamed?: 'everyone' | 'first';
}

const NOTHING_READ: HistoryMessage[] = [];

const AnswerNow: React.FC<{ entry: AgentEntry; session: TerminalSession; visible: boolean; onStop: () => void }> = ({ entry, session, visible, onStop }) => {
  const rows = useRoomRows((s) => s[entry.id]) ?? NOTHING_READ;
  const read = useMemo(() => tileChatItems(rows, session.cwd), [rows, session.cwd]);
  const waits = useTurnWaiting(session, visible);
  const asked = useNotificationStore((s) => s.notifications.some((n) => n.sessionId === session.id && !!n.prompt));
  const status = waits || asked ? 'waiting' : 'running';
  const { items, work } = useLiveWork(session.id, read, status);
  useEffect(() => (visible ? followAgentScreen(session.id) : undefined), [visible, session.id]);
  const said = items.find((item) => item.id === `${LIVE_ID}said`)?.text;
  const html = useMemo(() => (said ? renderMarkdown(said) : ''), [said]);
  return <>
    {html && <div className="chat-markdown grp-said" dangerouslySetInnerHTML={{ __html: html }} />}
    <WorkBar doing={doingNow(items, status, work?.doing)} since={work?.since ?? entry.at} tokens={work?.tokens} onInterrupt={onStop} />
  </>;
};

const Answer: React.FC<{ visible: boolean; entry: AgentEntry; live: RoomMember | undefined; scope: string; threadId: string; room: readonly RoomMember[]; onShowMember: (id: string) => void; onTakeBack: (entryId: string) => void }> = React.memo(({ visible, entry, live, scope, threadId, room, onShowMember, onTakeBack }) => {
  const session = useTerminalStore((s) => (live && entry.state === 'working' ? s.sessions.find((candidate) => candidate.id === live.id) : undefined));
  const html = useMemo(() => (entry.text ? renderMarkdown(entry.text) : ''), [entry.text]);
  const waiting = entry.state === 'queued', working = entry.state === 'working';
  const word = waiting ? 'is in a turn. Your message goes when it ends.'
    : working && !entry.text && !session ? 'is answering'
      : entry.state === 'elsewhere' ? (entry.command ? 'ran it in its own tab' : 'answered in its own tab')
        : entry.state === 'failed' ? 'did not get this message' : '';
  return (
    <article className={`grp-answer is-${entry.state}`} data-room-answer={entry.name}>
      <header className="grp-answer-head">
        <span className="grp-mark" aria-hidden="true"><OpenMark kind={openMarkKind(entry.cli)} size={14} /></span>
        <b className="grp-name">{entry.name}</b>
        {word && <span className="grp-word">{word}</span>}
        <span className="grp-acts">
          {waiting && <button type="button" onClick={() => onTakeBack(entry.id)} title={`Take this message back: ${entry.name} has not been sent it yet`}><CornerUpLeft size={12} aria-hidden="true" />Take back</button>}
          {working && live && !session && <button type="button" onClick={() => stopAnswer(scope, live.id)} title={`Stop ${entry.name}'s turn`}>Stop</button>}
          {entry.state === 'failed' && room.some((member) => member.name === entry.name)
            && <button type="button" onClick={() => { sendAgain(threadId, entry.id, room); }}><RotateCw size={12} aria-hidden="true" />Send again</button>}
          {live && <button type="button" className="grp-open" onClick={() => onShowMember(live.id)} aria-label={`Open ${entry.name}'s tab`} title={`Open ${entry.name}'s own tab`}><SquareArrowOutUpRight size={12} aria-hidden="true" /></button>}
        </span>
      </header>
      {entry.state === 'failed' && <p className="grp-error" role="alert"><CircleAlert size={13} aria-hidden="true" /><span>{entry.error || 'The message could not be delivered.'}</span></p>}
      {html && <div className="chat-markdown grp-said" dangerouslySetInnerHTML={{ __html: html }} />}
      {session && <AnswerNow entry={entry} session={session} visible={visible} onStop={() => stopAnswer(scope, session.id)} />}
    </article>
  );
});

const Said: React.FC<{ entry: YouEntry }> = React.memo(({ entry }) => (
  <div className="grp-you" data-room-you>
    <span className="grp-to">to {entry.everyone ? 'everyone' : listed(entry.toNames)}<time>{clock(entry.at)}</time></span>
    <article className="chat-user-row"><p>{entry.text.split(/(@[\p{L}\p{N}_-]+)/u).map((part, at) => (at % 2 ? <span key={at} className="grp-tag">{part}</span> : part))}</p></article>
  </div>
));

export const GroupChat: React.FC<GroupChatProps> = ({ members, visible, onShowMember, scope: given, unnamed = 'everyone' }) => {
  const here = useRoomScope();
  const scope = given ?? here;
  const room = useMemo(() => roomMembers(members, cliName), [members]);
  const threads = useGroupChat((s) => s.threads);
  const currentId = useGroupChat((s) => s.current[scope] ?? null);
  const listOpen = useGroupChat((s) => s.listOpen);
  const pinned = useThreadMarks((s) => s.pinned);
  const thread = currentId ? threads[currentId] : undefined;
  const entries: readonly RoomEntry[] = thread?.entries ?? NO_ENTRIES;

  const [draft, setDraft] = useState('');
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState<string[] | null>(null);
  const read = useMemo(() => addressees(draft, room), [draft, room]);
  const liveIds = useMemo(() => new Set(room.map((member) => member.id)), [room]);
  const chosen = picked?.filter((id) => liveIds.has(id)) ?? null;
  const firstOnly = unnamed === 'first' && read.how === 'unnamed' && room.length > 1;
  const toIds = chosen?.length ? chosen : firstOnly ? [room[0].id] : read.ids;
  const everyone = room.length > 1 && toIds.length === room.length;
  const toggle = (id: string) => {
    const next = toIds.includes(id) ? toIds.filter((other) => other !== id) : room.map((member) => member.id).filter((other) => other === id || toIds.includes(other));
    if (next.length) setPicked(next.length === read.ids.length && next.every((other) => read.ids.includes(other)) ? null : next);
  };
  const how = chosen?.length ? 'chosen here' : read.how === 'unnamed' ? (room.length > 1 ? (firstOnly ? `nobody named, so ${room[0].name} answers` : 'nobody named, so everyone') : '') : read.how === 'named' ? 'named in your message' : read.how === 'tagged' ? 'tagged' : '';

  const input = useRef<HTMLTextAreaElement | null>(null);
  const spot = useMemo(() => mentionAt(draft, caret), [draft, caret]);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const choices = useMemo<MentionChoice[]>(() => (spot && dismissed !== spot.from ? mentionChoices(spot.query, room) : []), [spot, dismissed, room]);
  const [choiceAt, setChoiceAt] = useState(0);
  useEffect(() => { setChoiceAt(0); }, [spot?.from, spot?.query]);
  const complete = useCallback((choice: MentionChoice) => {
    if (!spot) return;
    const next = completeMention(draft, spot, caret, choice.label);
    setDraft(next.text); setCaret(next.caret); setPicked(null);
    window.requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(next.caret, next.caret); });
  }, [draft, spot, caret]);
  const folders = useTerminalStore((s) => room.map((member) => { const tile = s.sessions.find((session) => session.id === member.id); return `${tile?.cwd ?? ''}\u0000${tile?.ssh ? 1 : 0}`; }).join('\n'));
  const slashAgents = useMemo<SlashAgent[]>(() => {
    const known = folders.split('\n');
    return room.flatMap((member, at) => {
      const [cwd = '', remote = '0'] = (known[at] ?? '').split('\u0000');
      return toIds.includes(member.id) && member.cli ? [{ cli: member.cli, cwd, local: remote !== '1' }] : [];
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, folders, toIds.join('\n')]);
  const slashRows = useSlashRows(slashAgents, draft.startsWith('/'));
  const slash = useSlashMenu({
    text: draft, onText: (value) => { setDraft(value); setDismissed(null); }, rows: slashRows, caret, disabled: !room.length,
    placeCaret: (at) => { setCaret(at); window.requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(at, at); }); },
  });
  const onKey = (event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (slash.onKey(event)) return true;
    if (!choices.length) return false;
    if (event.key === 'ArrowDown') { setChoiceAt((at) => (at + 1) % choices.length); return true; }
    if (event.key === 'ArrowUp') { setChoiceAt((at) => (at - 1 + choices.length) % choices.length); return true; }
    if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') { complete(choices[Math.min(choiceAt, choices.length - 1)]); return true; }
    if (event.key === 'Escape') { setDismissed(spot?.from ?? null); event.stopPropagation(); return true; }
    return false;
  };
  const tag = (name: string) => {
    const lead = draft && !/\s$/.test(draft) ? `${draft} ` : draft;
    const next = `${lead}@${name} `;
    setDraft(next); setCaret(next.length); setPicked(null);
    window.requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(next.length, next.length); });
  };

  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const onScroll = () => { const el = scroller.current; if (el) following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48; };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && visible && following.current) el.scrollTop = el.scrollHeight;
  }, [entries, visible, currentId]);
  useEffect(() => { following.current = true; }, [currentId]);

  const send = () => {
    if (!draft.trim() || !room.length) return;
    following.current = true;
    if (sayInRoom({ scope, text: draft, members: room, toIds: chosen?.length ? chosen : firstOnly ? toIds : undefined })) { setDraft(''); setCaret(0); setPicked(null); setDismissed(null); }
  };
  const onTakeBack = useCallback((entryId: string) => {
    const words = currentId ? takeBack(currentId, entryId) : null;
    if (!words) return;
    setDraft((current) => (current.trim() ? `${words}\n${current}` : words));
    setPicked(null);
    window.requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  }, [currentId]);
  const working = useMemo(() => entries.filter((entry): entry is AgentEntry => entry.kind === 'agent' && entry.state === 'working' && liveIds.has(entry.memberId)), [entries, liveIds]);

  useEffect(() => {
    if (!visible) return undefined;
    const frame = window.requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [visible, currentId]);

  const rows = useMemo<ThreadRow[]>(() => Object.values(threads).filter((candidate) => candidate.scope === scope).sort((a, b) => b.updatedAt - a.updatedAt).map((candidate) => ({
    id: candidate.id, title: candidate.title, provider: 'thread', cwd: '', updatedAt: candidate.updatedAt,
    pill: threadBusy(candidate) ? { kind: 'working' as const, label: 'Working' } : null, pinned: pinKey(candidate.id) in pinned, unread: false,
  })), [threads, scope, pinned]);
  const [folded, setFolded] = useState(NOTHING_FOLDED);
  const store = useGroupChat.getState;
  const open = (id: string | null) => { store().open(scope, id); };
  const step = (direction: 'previous' | 'next') => {
    if (!rows.length) return;
    const at = rows.findIndex((row) => row.id === currentId);
    const next = rows[Math.max(0, Math.min(rows.length - 1, (at < 0 ? -1 : at) + (direction === 'next' ? 1 : -1)))];
    if (next && next.id !== currentId) open(next.id);
  };

  return (
    <ThreadsShell layout="auto" open={listOpen} onOpenChange={store().setListOpen} label="Group chats" rows={rows} hidden={!visible} onStep={step} onNew={() => open(null)}
      panel={<ThreadsPanel label="Group chats" rows={rows} selectedId={currentId} grouping="recent" collapsed={folded} providerLabel={() => 'Group chat'} showFolder={false}
        emptyText="Nothing has been said in this room yet." note={given ? 'Saved on this computer' : 'Saved on this computer, with this Space'}
        onOpen={open} onClose={() => store().setListOpen(false)} onNew={() => open(null)}
        onToggleGroup={(key) => setFolded((current) => { const next = { ...current }; if (next[key]) delete next[key]; else next[key] = true; return next; })}
        onRename={(id, title) => store().rename(id, title)}
        onDelete={(id) => { useThreadMarks.getState().forget(pinKey(id)); store().remove(id); }}
        onPin={(id) => useThreadMarks.getState().togglePin(pinKey(id))} />}>
      <section className="chat-surface asg grp" hidden={!visible} aria-label="Group chat" data-group-chat>
        <div className="chat-thread-layout">
          {entries.length === 0
            ? <div className="grp-empty">
              <span className="grp-empty-mark" aria-hidden="true"><Users size={20} /></span>
              <h2>{room.length > 1 ? `Talk to all ${room.length} agents at once` : 'A room of one'}</h2>
              <p>Tag someone with <span className="grp-piece"><span className="grp-key">@</span>,</span> call the whole room with <span className="grp-piece"><span className="grp-key">@everyone</span>,</span> or simply write a name. With nobody named, {unnamed === 'first' && room.length > 1 ? `${room[0].name} answers and brings in the others` : 'a message goes to everyone'}. Each agent is told its own name with every message.</p>
              <div className="grp-roll" aria-label="In this room">
                {room.map((member) => (
                  <button key={member.id} type="button" onClick={() => tag(member.name)} title={`Tag ${member.name}`}>
                    <span className="grp-mark" aria-hidden="true"><OpenMark kind={openMarkKind(member.cli)} size={14} /></span>{member.name}
                  </button>
                ))}
              </div>
            </div>
            : <div ref={scroller} className="chat-transcript grp-stream" onScroll={onScroll}>
              <div className="chat-transcript__column">
                {entries.map((entry) => entry.kind === 'you'
                  ? <Said key={entry.id} entry={entry} />
                  : <Answer key={entry.id} visible={visible} entry={entry} scope={scope} threadId={thread!.id} room={room} onShowMember={onShowMember} onTakeBack={onTakeBack}
                    live={room.find((member) => member.id === entry.memberId && member.name === entry.name)} />)}
              </div>
            </div>}
          <div className="chat-thread-layout__composer grp-composer">
            {choices.length > 0 && (
              <ul className="grp-choices" role="listbox" aria-label="Tag someone">
                {choices.map((choice, at) => (
                  <li key={choice.key} role="option" aria-selected={at === choiceAt} className={at === choiceAt ? 'is-on' : undefined}
                    onMouseEnter={() => setChoiceAt(at)} onMouseDown={(event) => { event.preventDefault(); complete(choice); }}>
                    <span className="grp-mark" aria-hidden="true">{choice.everyone ? <Users size={14} /> : <OpenMark kind={openMarkKind(choice.cli)} size={14} />}</span>
                    <b>{choice.label}</b>
                    <span>{choice.everyone ? `all ${room.length} agents` : cliName(choice.cli ?? '')}</span>
                  </li>
                ))}
              </ul>
            )}
            {slash.menu}
            <ChatComposer value={draft} onChange={(value) => { setDraft(value); setDismissed(null); }} onSend={send} inputRef={input} onInputKeyDown={onKey} onCaret={setCaret}
              onStop={working.length ? () => { for (const entry of working) stopAnswer(scope, entry.memberId); } : undefined}
              sendDisabled={!draft.trim() || !room.length} disabled={!room.length}
              placeholder={room.length ? `Message ${everyone ? 'everyone' : listed(room.filter((member) => toIds.includes(member.id)).map((member) => member.name))}…` : 'There is no agent in this room.'}
              ariaLabel="Message the room"
              attachments={room.length > 0 && (
                <div className="grp-to-row" role="group" aria-label="Who this message is for">
                  <span className="grp-to-label">To</span>
                  {room.length > 1 && <button type="button" className="grp-chip grp-chip--all" aria-pressed={everyone} onClick={() => setPicked(read.ids.length === room.length ? null : room.map((member) => member.id))}>Everyone</button>}
                  {room.map((member) => (
                    <button key={member.id} type="button" className="grp-chip" aria-pressed={toIds.includes(member.id)} onClick={() => toggle(member.id)} title={`${member.name}, ${cliName(member.cli)}`}>
                      <span className="grp-mark" aria-hidden="true"><OpenMark kind={openMarkKind(member.cli)} size={12} /></span>{member.name}
                    </button>
                  ))}
                  {how && <span className="grp-how">{how}</span>}
                </div>
              )} />
          </div>
        </div>
      </section>
    </ThreadsShell>
  );
};

const NO_ENTRIES: readonly RoomEntry[] = [];
