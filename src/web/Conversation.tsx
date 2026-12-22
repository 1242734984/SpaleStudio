import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert, MessageSquareText, SquareTerminal, X } from 'lucide-react';
import type { RemoteSession, RemoteTranscriptPage } from '../renderer/lib/remote-sessions-model';
import type { PermissionNotification } from '../renderer/lib/permission-consent';
import type { ChatPendingSend } from '../renderer/stores/chat-store';
import { agentDisplayName } from '../shared/agent-clis';
import { ChatTranscript } from '../renderer/components/chat/ChatTranscript';
import { ChatComposer } from '../renderer/components/terminal/chat-composer';
import { withLiveItems } from '../renderer/components/terminal/tile-live';
import { HeldMessages } from '../renderer/components/chat/HeldMessages';
import { PromptAnswers } from '../renderer/components/notifications/PromptAnswers';
import { TileModelChips, tileSlashRows } from '../renderer/components/terminal/tile-model-chips';
import type { ComposerRow } from '../renderer/components/chat/chat-assist';
import { useSlashMenu } from '../renderer/components/chat/slash-menu';
import { slashAnswersInTerminal, slashCommandName } from '../shared/cli-slash-commands';
import { tr } from '../renderer/lib/i18n-runtime';
import { holdMessage, useHeldMessages } from '../renderer/lib/held-messages';
import { chatItemsOf, chatStatus, mergeTranscript, onlyScreen, promptKey, promptOf, TRANSCRIPT_PAGE, withFiles, type Transcript } from './model';
import { reason } from './link';
import { hasFeature, onPush, onReady, useWeb, webCall } from './store';
import { AttachButton, AttachmentStrip, useAgentChips, useAgentCommands, useWebAttachments, WebAccountChip } from './AgentFace';

// An agent's conversation as a tile's chat draws it: the same transcript, question card, waiting messages and
// composer, fed by the protocol instead of the app's stores.

const transcripts = new Map<string, Transcript>();
const READ_ROUNDS = 6;
const ANSWERED_HIDE_MS = 5_000;

export const Conversation: React.FC<{ session: RemoteSession; onShowTerminal: () => void }> = ({ session, onShowTerminal }) => {
  const id = session.id;
  const [transcript, setTranscript] = useState<Transcript | undefined>(() => transcripts.get(id));
  const [loaded, setLoaded] = useState(() => transcripts.has(id));
  const [readError, setReadError] = useState('');
  const reading = useRef(false);
  const again = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const read = useCallback(async () => {
    if (reading.current) { again.current = true; return; }
    reading.current = true;
    try {
      for (let round = 0; round < READ_ROUNDS; round++) {
        const kept = transcripts.get(id);
        const after = kept?.cursor;
        const page = await webCall<RemoteTranscriptPage>('session.transcript', { sessionId: id, limit: TRANSCRIPT_PAGE, ...(after ? { after } : {}) });
        const merged = mergeTranscript(kept, page, after);
        if (!merged) { transcripts.delete(id); continue; }
        transcripts.set(id, merged);
        if (alive.current) setTranscript(merged);
        if (!page.more || merged.cursor === after) break;
      }
      if (alive.current) setReadError('');
    } catch (failure) {
      if (alive.current) setReadError(reason(failure));
    } finally {
      reading.current = false;
      if (alive.current) setLoaded(true);
      if (again.current && alive.current) { again.current = false; void read(); }
    }
  }, [id]);

  useEffect(() => { void read(); }, [read]);
  useEffect(() => onPush((push) => { if (push.kind === 'transcript' && push.sessionId === id) void read(); }), [id, read]);
  useEffect(() => onReady(() => { void read(); }), [read]);

  const who = session.name;
  const providerName = session.cliId ? agentDisplayName(session.cliId) : who;
  const busy = session.state === 'working';
  const asking = session.state === 'asking';
  const ended = session.state === 'ended';
  const items = useMemo(() => chatItemsOf(transcript?.items ?? []), [transcript]);
  const live = busy ? session.live : undefined;
  const liveItems = useMemo(() => withLiveItems(items, busy, live, live), [items, busy, live]);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  // The tile's chips, "/" list and files, where the other side answers `agent.*`.
  const face = useWeb((s) => hasFeature(s.info, 'agent'));
  const { chips, tile, pickAccount } = useAgentChips(id, face, session.state, { showTerminal: onShowTerminal, failed: setSendError });
  const cli = chips.cli || session.cliId || '';
  const commands = useAgentCommands(id, face, draft.startsWith('/'));
  const surface = useRef<HTMLElement>(null);
  const chipOf = (row: ComposerRow) => surface.current?.querySelector<HTMLButtonElement>(`.asg-composer .asg-chip[aria-label="${CSS.escape(tr(row.id === 'effort' ? 'Reasoning effort' : 'Model'))}"]:not(:disabled)`);
  const slashRows = useMemo(() => tileSlashRows(commands.rows, chips.supported, chips.models.length > 0, chips.efforts.length > 0),
    [commands.rows, chips.supported, chips.models.length, chips.efforts.length]);
  const slash = useSlashMenu({ text: draft, onText: setDraft, rows: slashRows, disabled: ended, onRun: (row) => chipOf(row)?.click() });
  const files = useWebAttachments(id, setSendError);
  /** A message on its way, as in a tile (`terminal/TileChat.tsx`). */
  const [pending, setPending] = useState<{ text: string; at: number; sent: boolean; had: number } | null>(null);
  const saidBefore = (text: string) => items.filter((item) => item.kind === 'user' && item.text === text.trim()).length;
  useEffect(() => {
    if (pending && (saidBefore(pending.text) > pending.had || (pending.sent && !busy && Date.now() - pending.at > 60_000))) setPending(null);
  }, [items, pending, busy]);
  const pendingRow = useMemo<ChatPendingSend | undefined>(() => (pending ? {
    item: { id: 'web-pending', kind: 'user', text: pending.text, createdAt: pending.at, seq: Number.MAX_SAFE_INTEGER, streaming: false, attachments: [] },
    phase: pending.sent ? 'sent' : 'sending',
  } : undefined), [pending]);

  const deliver = async (text: string) => {
    const command = slashCommandName(text);
    if (!command) setPending({ text, at: Date.now(), sent: false, had: saidBefore(text) });
    try { await webCall('session.send', { sessionId: id, text }); } catch (failure) { if (alive.current) setPending(null); throw failure; }
    // A command whose answer is drawn on the terminal's screen shows the terminal, as the tile does.
    if (command && slashAnswersInTerminal(cli, text, commands.known)) onShowTerminal();
    if (alive.current && !command) setPending((current) => (current && current.text === text ? { ...current, at: Date.now(), sent: true } : current));
  };
  const heldKey = `web:${id}`;
  const held = useHeldMessages(heldKey, {
    ready: !busy && !asking && !sending && !ended && !chips.queued,
    deliver,
    onRestore: (value) => setDraft((current) => (current ? `${value}\n${current}` : value)),
    onError: (failure) => { if (alive.current) setSendError(reason(failure)); },
  });
  const send = async () => {
    const typed = draft.trim();
    const text = withFiles(typed, files.inserts);
    if (!text || sending || files.uploading) return;
    if (busy || asking) { holdMessage(heldKey, text); setDraft(''); files.clear(); return; }
    setSending(true); setSendError(''); setDraft('');
    try {
      await deliver(text);
      if (alive.current) files.clear();
    } catch (failure) {
      if (alive.current) { setDraft((current) => (current ? `${typed}\n${current}` : typed)); setSendError(reason(failure)); }
    } finally {
      if (alive.current) setSending(false);
    }
  };
  const interrupt = () => { void webCall('session.interrupt', { sessionId: id }).catch((failure) => setSendError(reason(failure))); };

  const prompt = asking ? promptOf(session) : null;
  const askedKey = promptKey(session);
  const [answered, setAnswered] = useState<{ key: string; at: number } | null>(null);
  useEffect(() => {
    if (!answered) return undefined;
    const timer = setTimeout(() => setAnswered(null), ANSWERED_HIDE_MS);
    return () => clearTimeout(timer);
  }, [answered]);
  const showAsk = asking && !(answered && answered.key === askedKey);

  const empty = !items.length && !pendingRow;
  const screenOnly = onlyScreen(transcript?.items ?? []);
  return (
    <section ref={surface} className="chat-surface asg tile-chat web-conversation" aria-label={`${who} as a chat`}>
      <div className="chat-thread-layout">
        {transcript?.truncated && !empty && <p className="web-earlier">Earlier messages are not shown here.</p>}
        {empty
          ? <div className="tile-chat-empty">
            <MessageSquareText size={22} aria-hidden="true" />
            <h2>{!loaded ? 'Loading the conversation…' : `Talk to ${who}`}</h2>
            <p>{readError
              ? `The conversation could not be read: ${readError}`
              : screenOnly
                ? `${providerName} does not share its conversation with SpaleStudio, so this shows what you send here and its final answers. Everything else is in its terminal.`
                : 'The same agent as in the terminal. Nothing here is saved as a chat.'}</p>
            <button type="button" className="tile-chat-terminal" onClick={onShowTerminal}><SquareTerminal size={13} aria-hidden="true" /> Show terminal</button>
          </div>
          : <ChatTranscript items={liveItems} pending={pendingRow} status={chatStatus(session.state)} work={live} onApprove={() => {}} bottomInset={12} receipts={screenOnly ? undefined : 'taken'} onInterrupt={busy ? interrupt : undefined} />}
        <div className="chat-thread-layout__composer">
          {showAsk && <WebAsk session={session} who={who} prompt={prompt} onShowTerminal={onShowTerminal} onSent={() => setAnswered({ key: askedKey, at: Date.now() })} />}
          {sendError && <div className="chat-inline-error" role="alert">
            <CircleAlert size={13} aria-hidden="true" /><span>{sendError}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setSendError('')}><X size={12} aria-hidden="true" /></button>
          </div>}
          <HeldMessages queue={held} canSendNow />
          {slash.menu}
          <ChatComposer value={draft} onChange={setDraft} onSend={() => { void send(); }} inputRef={slash.inputRef} onInputKeyDown={slash.onKey} onCaret={slash.onCaret}
            onStop={busy ? interrupt : undefined} sending={sending}
            sendDisabled={(!draft.trim() && !files.inserts.length) || sending || ended || files.uploading}
            disabled={ended}
            placeholder={ended ? 'This agent has ended.' : `Message ${who}…`}
            ariaLabel={`Message ${who}`}
            attachments={<AttachmentStrip files={files.files} onRemove={files.remove} />}
            controls={face ? <>
              <AttachButton disabled={ended} onFiles={files.add} />
              <TileModelChips tile={tile} providerName={providerName} disabled={ended} />
              <WebAccountChip cli={cli} account={chips.account} disabled={ended} onPick={pickAccount} />
            </> : undefined} />
        </div>
      </div>
    </section>
  );
};

/** TileAsk's card, with the question as the protocol sends it and the answer sent over the link. */
const WebAsk: React.FC<{ session: RemoteSession; who: string; prompt: ReturnType<typeof promptOf>; onShowTerminal: () => void; onSent: () => void }> = ({ session, who, prompt, onShowTerminal, onSent }) => {
  const permission = prompt?.kind === 'permission';
  const notification: PermissionNotification | null = prompt?.options.length ? { id: `web-ask:${session.id}`, sessionId: session.id, prompt, promptId: promptKey(session) } : null;
  return <div className={`tile-ask${permission ? ' tile-ask--permission' : ''}`} role="group" aria-label={`${who} asks`}>
    <div className="tile-ask-head">
      <span className="tile-ask-pulse" aria-hidden="true" />
      <span className="tile-ask-who">{who} {permission ? 'asks for permission' : 'asks you'}</span>
      <button type="button" className="tile-ask-terminal" onClick={onShowTerminal} title="Open the terminal">
        <SquareTerminal size={12} aria-hidden="true" /> Terminal
      </button>
    </div>
    {notification
      ? <PromptAnswers notification={notification} className="tile-ask-answers" onSent={onSent} onTyped={onShowTerminal} />
      : <>
        <p className="tile-ask-question">{prompt?.question || `${who} is waiting for your answer.`}</p>
        <div className="tile-ask-actions"><button type="button" className="tile-ask-primary" onClick={onShowTerminal}>Answer in terminal</button></div>
      </>}
  </div>;
};
