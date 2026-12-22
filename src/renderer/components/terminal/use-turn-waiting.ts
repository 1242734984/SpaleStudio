import { useEffect, useState, useSyncExternalStore } from 'react';
import type { TerminalSession } from '../../../shared/types';
import { terminalArchiveId } from '../../lib/terminal-io';
import { subscribeTileConversations, tileTurnWaiting } from '../../lib/tile-conversation';

const SETTLED_MS = 1_200;

export function useTurnWaiting(session: TerminalSession, wanted: boolean): boolean {
  const read = () => wanted && session.isActive !== false && tileTurnWaiting(session.id, terminalArchiveId(session.id) ?? session.archiveId, session.cliId ?? 'claude');
  const waiting = useSyncExternalStore(subscribeTileConversations, read, read);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!waiting) { setSettled(false); return undefined; }
    const timer = setTimeout(() => setSettled(true), SETTLED_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  return waiting && settled;
}
