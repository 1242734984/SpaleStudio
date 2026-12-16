import React from 'react';
import { showPermissionTerminal, type PermissionNotification } from '../../lib/permission-consent';
import { PromptAnswers } from './PromptAnswers';

/** A CLI's question inside a notification: every answer it offers, and a way to its terminal. */
export const PermissionActions: React.FC<{ notification: PermissionNotification }> = ({ notification: n }) =>
  <div className="permission-consent" onClick={e => e.stopPropagation()}>
    <PromptAnswers notification={n} onTyped={() => showPermissionTerminal(n)} />
    <button type="button" className="permission-consent-open" onClick={() => showPermissionTerminal(n)}>Show terminal</button>
  </div>;
