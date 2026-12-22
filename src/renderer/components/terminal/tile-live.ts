import type { ChatItem } from '../../../shared/chat-types';
import { stillRuns } from '../chat/tool-runs';

export interface LiveWork { since?: number; tokens?: string; thinking?: boolean; writing?: boolean }
export interface LiveWords { said?: string; doing?: string }

export const LIVE_ID = 'live:';
const LETTERS = 24;
const LOOK_BACK = 40;

const letters = (text: string): string => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
const isTool = (item: ChatItem): boolean => item.kind === 'tool' || item.kind === 'command';

export function alreadySaid(items: readonly ChatItem[], said: string): boolean {
  const live = letters(said);
  if (!live) return true;
  const head = live.slice(0, LETTERS);
  const tail = live.slice(-LETTERS);
  for (let index = items.length - 1; index >= 0 && index >= items.length - LOOK_BACK; index--) {
    if (items[index].kind !== 'assistant') continue;
    const known = letters(items[index].text);
    if (known.startsWith(head) || (live.length > LETTERS && known.endsWith(tail))) return true;
  }
  return false;
}

export function withLiveItems(items: ChatItem[], running: boolean, work: LiveWork | undefined, words: LiveWords | undefined): ChatItem[] {
  if (!running) return items;
  let end = items.length;
  while (end > 0 && isTool(items[end - 1]) && stillRuns(items[end - 1])) end--;
  const toolRuns = end < items.length;
  const base = { createdAt: 0, seq: items.length, text: '' };
  const out = [...items];
  const said = words?.said;
  if (said && !alreadySaid(items, said)) {
    out.splice(end, 0, { ...base, id: `${LIVE_ID}said`, kind: 'assistant', text: said, streaming: !toolRuns && !words?.doing && !!work?.writing });
  }
  if (!toolRuns && work?.thinking) out.push({ ...base, id: `${LIVE_ID}thinking`, kind: 'reasoning', streaming: true });
  return out.length === items.length ? items : out;
}
