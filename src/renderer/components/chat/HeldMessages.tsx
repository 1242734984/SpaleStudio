import React from 'react';
import type { HeldQueue } from '../../lib/held-messages';
import { MessageState } from './MessageState';
import './held-messages.css';

export const HeldMessages: React.FC<{ queue: HeldQueue; canSendNow?: boolean }> = ({ queue, canSendNow }) => {
  if (!queue.messages.length) return null;
  return <div className="held-list" role="list" aria-label="Messages waiting for the agent">
    {queue.messages.map(message => <div key={message.id} className="held-row" role="listitem">
      <span className="held-text" title={message.text}>{message.text}</span>
      <MessageState state="waits">
        {canSendNow && <button type="button" className="held-action" onClick={() => queue.sendNow(message.id)}>Send now</button>}
        <button type="button" className="held-action" title="Undo: back to the message box" onClick={() => queue.undo(message.id)}>Undo</button>
      </MessageState>
    </div>)}
  </div>;
};
