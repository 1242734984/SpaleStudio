import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, CircleAlert, Copy, FilePen, FileText, Search, SquareTerminal, Wrench, X, type LucideIcon } from 'lucide-react';
import { answerAttachmentIds, formatElapsed, formatMessageTime } from './chat-assist';
import { enhanceCodeBlocks, runCodeAction } from './chat-code-blocks';
import { ChatFind } from './ChatFind';
import { ChatQuote } from './ChatQuote';
import type { ChatItem, ChatThreadStatus } from '../../../shared/chat-types';
import { renderMarkdown } from '../../lib/sanitize-html';
import { visibleText } from '../../lib/chat-outgoing';
import { ChatApprovalCard } from './ChatApprovalCard';
import type { ChatPendingSend } from '../../stores/chat-store';
import { AttachmentCard, ChatArtifacts, withoutSvgSketches } from './ChatAttachments';
import { RetryAnswer, SourceChips, sourcesFrom } from './ChatSources';
import { ChatImagePreview } from './ChatImagePreview';
import { ToolBody } from './ToolCode';
import { MessageState, type MessageStateKind } from './MessageState';
import { changedLines, doingNow, runWords, stepWords, stillRuns, workOf, type Work } from './tool-runs';
import { useTranscriptScroll } from '../../hooks/useTranscriptScroll';



const FOLD_CHARS = 600;
const FOLD_LINES = 8;
const PLAIN_BYTES = 512 * 1024;
const SCROLL_END_AFTER_PX = 240;

export type ChatRow = { kind: 'item'; item: ChatItem } | { kind: 'work'; id: string; items: ChatItem[] };

export function groupChatItems(items: ChatItem[]): ChatRow[] {
  const rows: ChatRow[] = [];
  let work: ChatItem[] | null = null;
  for (const item of items) {
    if (item.kind === 'tool' || item.kind === 'command') {
      if (item.attachments?.length) { rows.push({kind:'work',id:'work-'+item.id,items:[item]}); work=null; continue; }
      if (work) work.push(item);
      else { work = [item]; rows.push({ kind: 'work', id: 'work-' + item.id, items: work }); }
      continue;
    }
    if ((item.kind === 'assistant' || item.kind === 'reasoning') && !item.text && !item.attachments?.length) continue;
    work = null;
    rows.push({ kind: 'item', item });
  }
  return rows;
}

const utf8Length = (text: string): number => new TextEncoder().encode(text).byteLength;

const CopyMessage: React.FC<{ text: string; what: 'message' | 'response' }> = ({ text, what }) => {
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  if (!text.trim()) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setDone(false), 1600);
    } catch { }
  };
  return (
    <button
      type="button"
      className={`chat-row-action${done ? ' chat-row-action--done' : ''}`}
      onClick={copy}
      aria-label={done ? 'Copied' : what === 'message' ? 'Copy message' : 'Copy response'}
    >
      {done ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      <span>{done ? 'Copied' : 'Copy'}</span>
    </button>
  );
};

const RowTime: React.FC<{ at: number }> = ({ at }) => (
  <time className="chat-row-time" dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>{formatMessageTime(at)}</time>
);

const UserRow: React.FC<{ item: ChatItem; threadId?: string; delivery?: ChatPendingSend['phase']; state?: MessageStateKind }> = ({ item: sent, threadId, delivery, state = delivery }) => {
  const item = useMemo(() => { const text = visibleText(sent.text); return text === sent.text ? sent : { ...sent, text }; }, [sent]);
  const foldable = item.text.length > FOLD_CHARS || item.text.split(/\r?\n/).length > FOLD_LINES;
  const [folded, setFolded] = useState(true);
  const images = (item.attachments ?? []).filter(a => a.mimeType.startsWith('image/') && a.size <= 20 * 1024 * 1024);
  const files = (item.attachments ?? []).filter(a => !images.includes(a));
  return (
    <div className="chat-user-turn">
    <article className={`chat-user-row${delivery ? ' chat-user-row--pending' : ''}${images.length ? ' chat-user-row--media' : ''}${foldable && folded ? ' chat-user-row--folded' : ''}`}>
      {threadId && images.length > 0 && <div className="chat-user-images">{images.map(a => <AttachmentCard key={a.id} threadId={threadId} attachment={a} message />)}</div>}
      {threadId && files.length > 0 && <div className="chat-attachment-strip chat-attachment-strip--message">{files.map(a => <AttachmentCard key={a.id} threadId={threadId} attachment={a} compact />)}</div>}
      {item.text && <p>{item.text}</p>}
      {foldable && <button type="button" onClick={() => setFolded(value => !value)}>{folded ? 'Show more' : 'Show less'}</button>}
    </article>
    {state && <MessageState state={state} />}
    <div className="chat-row-actions chat-row-actions--user">{!delivery && item.createdAt > 0 && <RowTime at={item.createdAt} />}<CopyMessage text={item.text} what="message" /></div>
    </div>
  );
};

const AssistantRow = memo<{ item: ChatItem; threadId?: string; retryText?: string }>(({ item, threadId, retryText }) => {
  const markdown = useRef<HTMLDivElement>(null);
  const [imagePreview, setImagePreview] = useState<{src: string; name: string} | null>(null);
  const openImage = (target: EventTarget | null) => {
    if (!(target instanceof HTMLImageElement) || !target.currentSrc) return false;
    setImagePreview({ src: target.currentSrc, name: target.alt || 'Image' });
    return true;
  };
  const plain = item.text.length > PLAIN_BYTES / 4 && utf8Length(item.text) > PLAIN_BYTES;
  const html = useMemo(() => (plain ? '' : renderMarkdown(!threadId || item.streaming ? item.text : withoutSvgSketches(item.text), {localFiles: !!threadId})), [item.text, item.streaming, plain, threadId]);
  useEffect(() => { enhanceCodeBlocks(markdown.current, !item.streaming); }, [html, item.streaming]);
  useEffect(() => {
    for (const image of markdown.current?.querySelectorAll('img') ?? []) {
      image.tabIndex = 0;
      image.setAttribute('role', 'button');
      image.setAttribute('aria-label', `Preview ${image.alt || 'image'}`);
    }
  }, [html]);
  const sources = useMemo(() => (plain || item.streaming ? [] : sourcesFrom(html)), [html, plain, item.streaming]);
  return (
    <div className="chat-assistant-row">
      {plain ? <p className="chat-markdown__plain">{item.text}</p> : <div ref={markdown} className="chat-markdown" dangerouslySetInnerHTML={{ __html: html }}
        onClick={event => { if (runCodeAction(event.target) || openImage(event.target)) { event.preventDefault(); event.stopPropagation(); } }}
        onKeyDown={event => { if ((event.key === 'Enter' || event.key === ' ') && openImage(event.target)) { event.preventDefault(); event.stopPropagation(); } }} />}
      {threadId && !item.streaming && (!plain || !!item.attachments?.length) && <ChatArtifacts threadId={threadId} item={item} />}
      {imagePreview && <ChatImagePreview {...imagePreview} onClose={() => setImagePreview(null)} />}
      {!item.streaming && (
        <div className={`chat-row-actions${sources.length ? ' chat-row-actions--sources' : ''}`}>
          <CopyMessage text={item.text} what="response" />
          {threadId && retryText !== undefined && <RetryAnswer threadId={threadId} text={retryText} />}
          <SourceChips sources={sources} />
          {item.createdAt > 0 && <RowTime at={item.createdAt} />}
        </div>
      )}
    </div>
  );
});
AssistantRow.displayName = 'AssistantRow';

const ReasoningRow: React.FC<{ item: ChatItem }> = ({ item }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="chat-reasoning-row">
      <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <ChevronRight size={10} className={open ? 'chat-chevron--open' : undefined} aria-hidden="true" />
        {item.streaming ? 'Thinking…' : 'Thought'}
      </button>
      {open && <p>{item.text}</p>}
    </div>
  );
};

const WORK_ICONS: Record<Work, LucideIcon> = { command: SquareTerminal, read: FileText, edit: FilePen, search: Search, other: Wrench };

const StepMark: React.FC<{ status: 'failed' | 'completed' | 'running' | null }> = ({ status }) => (status === 'failed'
  ? <span className="chat-work-entry__status chat-work-entry__status--failed"><X size={12} aria-hidden="true" /><span className="chat-sr-only">Failed</span></span>
  : status === 'completed'
    ? <span className="chat-work-entry__status chat-work-entry__status--completed"><Check size={12} aria-hidden="true" /><span className="chat-sr-only">Completed</span></span>
    : status === 'running'
      ? <span className="chat-work-entry__status"><i className="chat-work-entry__running" /><span className="chat-sr-only">Running</span></span>
      : null);

const ChangedLines: React.FC<{ items: readonly ChatItem[] }> = ({ items }) => {
  const { added, removed } = useMemo(() => changedLines(items), [items]);
  return <>{added > 0 && <span className="chat-work-entry__added">+{added}</span>}{removed > 0 && <span className="chat-work-entry__removed">−{removed}</span>}</>;
};

const WorkEntry: React.FC<{ item: ChatItem; running: boolean; threadId?: string; shownInAnswer?: ReadonlySet<string> }> = ({ item, running, threadId, shownInAnswer }) => {
  const [open, setOpen] = useState(false);
  const hasText = !!item.text || !!item.code;
  const { title, of } = stepWords(item);
  const Icon = WORK_ICONS[workOf(item)];
  return (
    <div className="chat-work-entry">
      <button type="button" disabled={!hasText} aria-expanded={hasText ? open : undefined} onClick={() => setOpen(value => !value)}>
        <Icon size={14} aria-hidden="true" />
        <strong>{title}</strong>
        {of && <span title={of}>{of}</span>}
        <i className="chat-work-entry__spacer" />
        <ChangedLines items={useMemo(() => [item], [item])} />
        <StepMark status={item.status === 'failed' || item.status === 'completed' ? item.status : running ? 'running' : null} />
        {hasText && <ChevronDown size={11} className={`chat-work-entry__chevron${open ? ' chat-chevron--up' : ''}`} aria-hidden="true" />}
      </button>
      {open && hasText && <ToolBody item={item} />}
      {threadId && !!item.attachments?.length && <ChatArtifacts threadId={threadId} item={item} hide={shownInAnswer} />}
    </div>
  );
};

/** Commands and other tools used one after another: one line for all of them, opened with a press. */
const WorkGroup: React.FC<{ items: ChatItem[]; running: boolean; threadId?: string; shownInAnswer?: ReadonlySet<string> }> = ({ items, running, threadId, shownInAnswer }) => {
  const [expanded, setExpanded] = useState(false);
  const several = items.length > 1;
  const now = running && items.some(stillRuns);
  const works = new Set(items.map(workOf));
  const Icon = WORK_ICONS[works.size === 1 ? workOf(items[0]) : 'command'];
  return (
    <div className={`chat-work-group${several && expanded ? ' is-open' : ''}`}>
      {several && (
        <button type="button" className="chat-work-group__toggle" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
          <Icon size={14} aria-hidden="true" />
          <strong>{runWords(items, now)}</strong>
          <ChangedLines items={items} />
          <StepMark status={now ? 'running' : items.every(item => item.status === 'failed') ? 'failed' : items.some(item => !stillRuns(item)) ? 'completed' : null} />
          <ChevronDown size={11} className={`chat-work-entry__chevron${expanded ? ' chat-chevron--up' : ''}`} aria-hidden="true" />
        </button>
      )}
      {(!several || expanded) && items.map(item => <WorkEntry key={item.id} item={item} running={running} threadId={threadId} shownInAnswer={shownInAnswer} />)}
    </div>
  );
};

/** What the agent is doing now, in a place of its own over the message box: it stays put while the conversation moves. */
const WorkBar: React.FC<{ doing: string; since?: number; tokens?: string; onInterrupt?: () => void }> = ({ doing, since, tokens, onInterrupt }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [since]);
  return (
    <div className="chat-working-row">
      <i aria-hidden="true" />
      <div className="chat-working-row__words">
        <b role="status" title={doing}>{doing}</b>
        {(!!since || !!tokens) && <small>
          {!!since && <time className="chat-working-row__time">{formatElapsed(now - since)}</time>}
          {!!since && !!tokens && <span aria-hidden="true">·</span>}
          {!!tokens && <span className="chat-working-row__tokens">{tokens} tokens</span>}
        </small>}
      </div>
      {onInterrupt && <button type="button" className="chat-working-row__stop" onClick={onInterrupt}>Interrupt</button>}
    </div>
  );
};

const CLIENT_NOTICE = /^Full-history hydration is deprecated\b/;

const ItemRow: React.FC<{ item: ChatItem; threadId?: string; retryText?: string; state?: MessageStateKind; onApprove: (requestId: string, decision: string) => void }> = ({ item, threadId, retryText, state, onApprove }) => {
  switch (item.kind) {
    case 'user': return <UserRow item={item} threadId={threadId} state={state} />;
    case 'assistant': return <AssistantRow item={item} threadId={threadId} retryText={retryText} />;
    case 'reasoning': return <ReasoningRow item={item} />;
    case 'approval': return <ChatApprovalCard item={item} onApprove={onApprove} />;
    case 'error': return <div className="chat-error-row" role="alert"><CircleAlert size={14} aria-hidden="true" /><span>{item.text || item.title || 'The agent reported an error.'}</span></div>;
    case 'note':
      if (item.detail === 'switch') return <div className="chat-switch-row" role="separator" aria-label={`Model changed: ${item.text}`}><span>{item.text}</span></div>;
      if (item.detail === 'agent-switch') return <div className="chat-switch-row" role="separator" aria-label={`Agent changed: ${item.text}`}><span>{item.text}</span></div>;
      return CLIENT_NOTICE.test(item.text ?? '') ? null : <p className="chat-note-row">{item.text || item.title}</p>;
    default: return null;
  }
};

export interface ChatTranscriptProps {
  threadId?: string;
  items: ChatItem[];
  pending?: ChatPendingSend;
  status: ChatThreadStatus;
  moreItems?: boolean;
  onLoadOlder?: () => void;
  onApprove: (requestId: string, decision: string) => void;
  bottomInset?: number;
  onQuote?: (text: string) => void;
  /**
   * Says under the person's newest message whether the agent read it. `taken`: a message is in `items` once the agent
   * took it. `answered`: it is there as soon as it was sent, so only what the agent does after it says so.
   */
  receipts?: 'taken' | 'answered';
  /** What the agent's own program says of its work now: since when, and how many tokens it wrote. */
  work?: { since?: number; tokens?: string };
  onInterrupt?: () => void;
}

export const ChatTranscript: React.FC<ChatTranscriptProps> = ({ threadId, items, pending, status, moreItems, onLoadOlder, onApprove, bottomInset = 24, onQuote, receipts, work, onInterrupt }) => {
  const host = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const running = status === 'running' || status === 'waiting';
  const rows = useMemo(() => groupChatItems(items), [items]);
  const retry = useMemo(() => {
    let lastAssistant: string | undefined;
    let lastUser: string | undefined;
    for (const item of items) {
      if (item.kind === 'assistant' && item.text.trim()) lastAssistant = item.id;
      if (item.kind === 'user' && item.text.trim()) lastUser = item.text;
    }
    return lastAssistant && lastUser ? { id: lastAssistant, text: lastUser } : undefined;
  }, [items]);
  useTranscriptScroll(host, stick);
  const shownInAnswer = useMemo(() => answerAttachmentIds(items), [items]);
  const turnStart = useMemo(() => { for (let i = items.length - 1; i >= 0; i -= 1) if (items[i].kind === 'user') return items[i].createdAt; return undefined; }, [items]);

  const newest = useMemo<{ id: string; state: MessageStateKind } | null>(() => {
    if (!receipts || pending) return null;
    for (let i = items.length - 1, after = false; i >= 0; i -= 1) {
      if (items[i].kind === 'user') return { id: items[i].id, state: receipts === 'taken' || !running || after ? 'read' : 'sent' };
      if (items[i].kind !== 'note') after = true;
    }
    return null;
  }, [items, receipts, pending, running]);

  const [awayFromEnd, setAwayFromEnd] = useState(false);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const read = () => setAwayFromEnd(node.scrollHeight - node.scrollTop - node.clientHeight > SCROLL_END_AFTER_PX);
    read();
    const sizes = new ResizeObserver(read);
    sizes.observe(node);
    if (node.firstElementChild) sizes.observe(node.firstElementChild);
    node.addEventListener('scroll', read, { passive: true });
    return () => { sizes.disconnect(); node.removeEventListener('scroll', read); };
  }, []);
  const scrollToEnd = () => { const node = host.current; if (node) { stick.current = true; node.scrollTop = node.scrollHeight; } };

  const [findRequest, setFindRequest] = useState(0);
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    const surface = host.current?.closest('.chat-surface');
    if (!surface) return;
    const open = (event: Event) => {
      const key = event as KeyboardEvent;
      if (!key.ctrlKey || key.shiftKey || key.altKey || key.key.toLowerCase() !== 'f') return;
      key.preventDefault();
      key.stopPropagation();
      setFinding(true);
      setFindRequest(request => request + 1);
    };
    surface.addEventListener('keydown', open);
    return () => surface.removeEventListener('keydown', open);
  }, []);
  const closeFind = useCallback(() => { setFinding(false); host.current?.closest('.chat-surface')?.querySelector('textarea')?.focus(); }, []);
  const stopFollowing = useCallback(() => { stick.current = false; }, []);

  return <>
    {finding && <ChatFind host={host} content={items} focusRequest={findRequest} onClose={closeFind} onJump={stopFollowing} />}
    {onQuote && <ChatQuote host={host} onQuote={onQuote} />}
    <div className="chat-transcript" ref={host}>
      <div className="chat-transcript__column" style={{ paddingBottom: bottomInset }}>
        {moreItems && onLoadOlder && (
          <div className="chat-transcript__earlier"><button type="button" onClick={() => { stick.current = false; onLoadOlder(); }}>Show earlier messages</button></div>
        )}
        {rows.map(row => (row.kind === 'work'
          ? <WorkGroup key={row.id} items={row.items} running={running} threadId={threadId} shownInAnswer={shownInAnswer} />
          : <ItemRow key={row.item.id} threadId={threadId} item={row.item} retryText={!running && retry?.id === row.item.id ? retry.text : undefined} state={newest?.id === row.item.id ? newest.state : undefined} onApprove={onApprove} />))}
        {pending && <UserRow key={pending.item.id} threadId={threadId} item={pending.item} delivery={pending.phase} />}
        {awayFromEnd && <div className="chat-scroll-end"><button type="button" onPointerDown={event => event.preventDefault()} onClick={scrollToEnd}><ChevronDown size={13} aria-hidden="true" />Scroll to end{running && <span>· Working</span>}</button></div>}
      </div>
    </div>
    {running && (!pending || receipts === 'taken') && <WorkBar doing={doingNow(items, status)} since={work?.since ?? turnStart} tokens={work?.tokens} onInterrupt={onInterrupt} />}
  </>;
};
