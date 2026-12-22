import React, { useEffect, useState } from 'react';
import { formatElapsed } from './chat-assist';

export const WorkBar: React.FC<{ doing: string; since?: number; tokens?: string; onInterrupt?: () => void }> = ({ doing, since, tokens, onInterrupt }) => {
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
