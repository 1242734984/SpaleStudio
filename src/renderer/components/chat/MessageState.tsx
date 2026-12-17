import React from 'react';
import './held-messages.css';
import { Check, CheckCheck, Clock3, Loader2 } from 'lucide-react';

/** How far a message of the person's got: still here, on its way, with the agent, read by it. */
export type MessageStateKind = 'waits' | 'uploading' | 'sending' | 'sent' | 'read';

/** The line under a message of the person's that says how far it got, with what can still be done about it. */
export const MessageState: React.FC<{ state: MessageStateKind; children?: React.ReactNode }> = ({ state, children }) => (
  <div className={`chat-message-state chat-message-state--${state}${state === 'uploading' || state === 'sending' ? ' chat-upload-status' : ''}`} role="status">
    {state === 'waits' ? <Clock3 size={12} aria-hidden="true" />
      : state === 'sent' ? <Check size={12} aria-hidden="true" />
        : state === 'read' ? <CheckCheck size={13} aria-hidden="true" />
          : <Loader2 size={12} className="asg-spin" aria-hidden="true" />}
    <span>{state === 'waits' ? 'Not sent yet, waits for the agent' : state === 'uploading' ? 'Uploading…' : state === 'sending' ? 'Sending…' : state === 'sent' ? 'Sent, not read yet' : 'Read'}</span>
    {children}
  </div>
);
