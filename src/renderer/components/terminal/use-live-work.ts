import { useMemo } from 'react';
import type { ChatItem, ChatThreadStatus } from '../../../shared/chat-types';
import { useAgentScreen } from '../../lib/agent-screen';
import { withLiveItems } from './tile-live';

export interface ShownWork { since?: number; tokens?: string; doing?: string }

export function useLiveWork(terminalId: string, items: ChatItem[], status: ChatThreadStatus): { items: ChatItem[]; work: ShownWork | undefined } {
  const screen = useAgentScreen(terminalId);
  const work = screen?.work;
  const words = screen?.live;
  const shown = useMemo(() => (work || words?.doing ? { ...work, ...(words?.doing ? { doing: words.doing } : {}) } : undefined), [work, words?.doing]);
  const live = useMemo(() => withLiveItems(items, status !== 'idle', work, words), [items, status, work, words]);
  return { items: live, work: shown };
}
