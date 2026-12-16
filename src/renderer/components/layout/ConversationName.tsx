import React, { useMemo } from 'react';
import type { TerminalSession } from '../../../shared/types';
import { shownTitle, sidebarTitle, useTileTitle } from '../../lib/tile-titles';

export const ConversationName: React.FC<{ session: TerminalSession | undefined }> = ({ session }) => {
  const raw = useTileTitle(session);
  const title = useMemo(() => sidebarTitle(raw), [raw]);
  if (!title) return null;
  return <span className="sb-sub-title" title={shownTitle(raw)}>{title}</span>;
};
