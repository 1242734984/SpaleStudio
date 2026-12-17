import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';

// Find in the thread, with the bar's place and behaviour taken from T3 Code
// (apps/web/src/components/chat/ThreadFindBar.tsx), Copyright (c) 2026 T3 Tools
// Inc., MIT licence. See THIRD-PARTY-NOTICES.md.

const MAX_MATCHES = 2000;
const ALL = 'chat-find';
const ACTIVE = 'chat-find-active';
const TEXT = '.chat-user-row p, .chat-markdown, .chat-markdown__plain, .chat-reasoning-row p, .chat-work-group__toggle strong, .chat-work-entry strong, .chat-work-entry > button > span, .chat-work-entry pre, .chat-error-row span, .chat-note-row, .chat-approval-card__head strong, .chat-approval-card__detail';

function blockRanges(block: Element, needle: string, out: Range[]): void {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode: node => (node.parentElement?.closest('.chat-code__head, .chat-sr-only') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes: Text[] = [];
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) { nodes.push(node as Text); text += (node as Text).data; }
  const haystack = text.toLowerCase();
  const at = (offset: number, end: boolean): [Text, number] | null => {
    let seen = 0;
    for (const node of nodes) {
      const next = seen + node.data.length;
      if (end ? offset <= next : offset < next) return [node, offset - seen];
      seen = next;
    }
    return null;
  };
  for (let index = haystack.indexOf(needle); index >= 0 && out.length < MAX_MATCHES; index = haystack.indexOf(needle, index + needle.length)) {
    const start = at(index, false), end = at(index + needle.length, true);
    if (!start || !end) continue;
    const range = document.createRange();
    range.setStart(start[0], start[1]);
    range.setEnd(end[0], end[1]);
    out.push(range);
  }
}

function collectRanges(root: HTMLElement, query: string): Range[] {
  const needle = query.toLowerCase();
  if (!needle) return [];
  const out: Range[] = [];
  const blocks = [...root.querySelectorAll(TEXT)].filter((block, _, all) => !all.some(other => other !== block && other.contains(block)));
  for (const block of blocks) { if (out.length >= MAX_MATCHES) break; blockRanges(block, needle, out); }
  return out;
}

const paint = (name: string, ranges: Range[]) => {
  if (typeof CSS === 'undefined' || !CSS.highlights) return;
  if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges)); else CSS.highlights.delete(name);
};

export interface ChatFindProps {
  host: React.RefObject<HTMLDivElement>;
  content: unknown;
  onClose: () => void;
  focusRequest: number;
  onJump: () => void;
}

export const ChatFind: React.FC<ChatFindProps> = ({ host, content, onClose, focusRequest, onJump }) => {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [ranges, setRanges] = useState<Range[]>([]);
  const [active, setActive] = useState(0);
  const shownFor = useRef('');

  useEffect(() => { input.current?.focus(); input.current?.select(); }, [focusRequest]);
  useEffect(() => {
    const found = host.current ? collectRanges(host.current, query.trim()) : [];
    setRanges(found);
    setActive(index => (found.length ? Math.min(index, found.length - 1) : 0));
    paint(ALL, found);
    if (shownFor.current === query) return;
    shownFor.current = query;
    if (found.length) { onJump(); found[0].startContainer.parentElement?.scrollIntoView({ block: 'center' }); }
  }, [host, query, content, onJump]);
  useEffect(() => { paint(ACTIVE, ranges[active] ? [ranges[active]] : []); }, [ranges, active]);
  useEffect(() => () => { paint(ALL, []); paint(ACTIVE, []); }, []);

  const go = useCallback((step: number) => {
    if (!ranges.length) return;
    const next = (active + step + ranges.length) % ranges.length;
    setActive(next);
    onJump();
    ranges[next].startContainer.parentElement?.scrollIntoView({ block: 'center' });
  }, [active, ranges, onJump]);

  const typed = query.trim().length > 0;
  return <div className="chat-find" role="search" aria-label="Find in thread" onContextMenu={event => event.stopPropagation()}>
    <input ref={input} type="search" value={query} aria-label="Find in thread" placeholder="Find in thread" maxLength={200} spellCheck={false} autoComplete="off"
      onChange={event => { setQuery(event.target.value); setActive(0); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') { event.preventDefault(); go(event.shiftKey ? -1 : 1); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
      }} />
    <span className={`chat-find__count${typed && !ranges.length ? ' chat-find__count--none' : ''}`} aria-live="polite">{typed ? (ranges.length ? `${active + 1}/${ranges.length}` : '0/0') : ''}</span>
    <button type="button" aria-label="Previous match" disabled={!ranges.length} onClick={() => go(-1)}><ChevronUp size={13} aria-hidden="true" /></button>
    <button type="button" aria-label="Next match" disabled={!ranges.length} onClick={() => go(1)}><ChevronDown size={13} aria-hidden="true" /></button>
    <button type="button" aria-label="Close find" onClick={onClose}><X size={13} aria-hidden="true" /></button>
  </div>;
};
