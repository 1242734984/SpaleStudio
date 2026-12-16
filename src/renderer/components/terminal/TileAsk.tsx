import React, { useEffect, useState } from 'react';
import { SquareTerminal, X } from 'lucide-react';
import { useNotificationStore } from '../../stores/notification-store';
import { PromptAnswers } from '../notifications/PromptAnswers';
import { browserDevice } from '../../lib/browser-places';

type Notifications = ReturnType<typeof useNotificationStore.getState>;
/** The question a terminal's agent waits on, also once its pop-up is gone. */
export const askedIn = (state: Pick<Notifications, 'notifications' | 'history'>, sessionId: string) =>
  state.notifications.find(n => n.sessionId === sessionId && !!n.prompt) ?? state.history?.find(n => n.sessionId === sessionId && !!n.prompt);

/**
 * The agent asks which browser to use, and its terminal can only say "Browser 1", "Browser 2": this lies over that
 * list and says which is which. The terminal keeps the keyboard, so 1, 2 and 3 answer there as before.
 */
export const TerminalBrowserAsk: React.FC<{ sessionId: string; who: string }> = ({ sessionId, who }) => {
  const notification = useNotificationStore(state => askedIn(state, sessionId));
  const [hidden, setHidden] = useState<string | null>(null);
  const shown = notification?.prompt?.options.some(browserDevice) && notification.promptId !== hidden ? notification : undefined;
  const id = shown?.id;
  // Asked right here, it needs no pop-up as well.
  useEffect(() => { if (id) useNotificationStore.getState().dismiss(id); }, [id]);
  if (!shown) return null;
  return <div className="tile-ask terminal-browser-ask" role="group" aria-label={`${who} asks`}>
    <div className="tile-ask-head">
      <span className="tile-ask-pulse" aria-hidden="true" />
      <span className="tile-ask-who">{who} asks you</span>
      <button type="button" className="tile-ask-terminal" onClick={() => setHidden(shown.promptId ?? null)} aria-label="Show the terminal under this" title="Show the terminal under this">
        <X size={13} aria-hidden="true" />
      </button>
    </div>
    <PromptAnswers notification={shown} className="tile-ask-answers" />
  </div>;
};

export const TileAsk: React.FC<{ sessionId: string; who: string; onShowTerminal: () => void }> = ({ sessionId, who, onShowTerminal }) => {
  const notification = useNotificationStore(state => askedIn(state, sessionId));
  const prompt = notification?.prompt;
  const permission = prompt?.kind === 'permission';
  return <div className={`tile-ask${permission ? ' tile-ask--permission' : ''}`} role="group" aria-label={`${who} asks`}>
    <div className="tile-ask-head">
      <span className="tile-ask-pulse" aria-hidden="true" />
      <span className="tile-ask-who">{who} {permission ? 'asks for permission' : 'asks you'}</span>
      <button type="button" className="tile-ask-terminal" onClick={onShowTerminal} title="Open the terminal">
        <SquareTerminal size={12} aria-hidden="true" /> Terminal
      </button>
    </div>
    {notification && prompt
      ? <PromptAnswers notification={notification} className="tile-ask-answers" onTyped={onShowTerminal} />
      : <>
        <p className="tile-ask-question">{who} is waiting for your answer.</p>
        <div className="tile-ask-actions"><button type="button" className="tile-ask-primary" onClick={onShowTerminal}>Answer in terminal</button></div>
      </>}
  </div>;
};
