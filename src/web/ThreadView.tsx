import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CircleAlert, MessageSquareText, Play, Square, Users, X } from 'lucide-react';
import type { ChatPendingSend } from '../renderer/stores/chat-store';
import { agentDisplayName } from '../shared/agent-clis';
import { ChatTranscript } from '../renderer/components/chat/ChatTranscript';
import { ChatComposer, ChipSelect, type ChipRow } from '../renderer/components/terminal/chat-composer';
import { HeldMessages } from '../renderer/components/chat/HeldMessages';
import { holdMessage, useHeldMessages } from '../renderer/lib/held-messages';
import { chatThreadItems, chatWords, leaf, swarmChatItems, swarmWords, type RemoteChat, type RemoteSwarm } from './model';
import { reason } from './link';
import { closeOpen, onPush, onReady, openAgent, useWeb, webCall } from './store';
import { Confirm } from './Confirm';

// SpaleChat conversations and Swarms on the page, through chat.read/chat.send and swarm.read/swarm.send/stop/resume:
// read with the window's transcript, written to with its composer.

const READ_AFTER_PUSH_MS = 250;

/** Reads `method` now, after a push of `kind`, and when the link is back. */
function useRead<T>(method: string, id: string, kind: 'chat' | 'swarm') {
  const [value, setValue] = useState<T | null>(null);
  const [problem, setProblem] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const read = useCallback(async () => {
    try {
      const answer = await webCall<T>(method, { id });
      if (alive.current) { setValue(answer); setProblem(''); }
    } catch (failure) {
      if (alive.current) setProblem(reason(failure));
    }
  }, [method, id]);
  useEffect(() => { void read(); }, [read]);
  useEffect(() => onReady(() => { void read(); }), [read]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = onPush((push) => {
      if (push.kind !== kind || timer) return;
      timer = setTimeout(() => { timer = null; void read(); }, READ_AFTER_PUSH_MS);
    });
    return () => { off(); if (timer) clearTimeout(timer); };
  }, [kind, read]);
  return { value, problem, read };
}

const Head: React.FC<{ title: string; meta: React.ReactNode; children?: React.ReactNode }> = ({ title, meta, children }) => (
  <div className="web-toolbar web-agent-head">
    <button type="button" className="web-icon web-back" aria-label="Back to the agents" onClick={closeOpen}><ArrowLeft size={15} aria-hidden="true" /></button>
    <div className="web-agent-title"><h2>{title}</h2><span className="web-agent-meta">{meta}</span></div>
    <span className="web-grow" />
    {children}
  </div>
);

const ErrorLine: React.FC<{ text: string; onClose: () => void }> = ({ text, onClose }) => (
  <div className="chat-inline-error" role="alert">
    <CircleAlert size={13} aria-hidden="true" /><span>{text}</span>
    <button type="button" aria-label="Dismiss" onClick={onClose}><X size={12} aria-hidden="true" /></button>
  </div>
);

export const ChatThreadView: React.FC<{ id: string }> = ({ id }) => {
  const summary = useWeb((s) => s.chats.find((chat) => chat.id === id) ?? null);
  const { value: chat, problem, read } = useRead<RemoteChat>('chat.read', id, 'chat');
  const status = chat?.status ?? summary?.status ?? 'idle';
  const title = chat?.title || summary?.title || 'SpaleChat';
  const provider = chat?.provider || summary?.provider || '';
  const items = useMemo(() => (chat ? chatThreadItems(chat) : []), [chat]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [pending, setPending] = useState<{ text: string; at: number; had: number } | null>(null);
  const saidBefore = (text: string) => items.filter((item) => item.kind === 'user' && item.text.trim() === text.trim()).length;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (pending && (saidBefore(pending.text) > pending.had || Date.now() - pending.at > 60_000)) setPending(null);
  }, [items, pending]);
  const pendingRow = useMemo<ChatPendingSend | undefined>(() => (pending ? {
    item: { id: 'web-chat-pending', kind: 'user', text: pending.text, createdAt: pending.at, seq: Number.MAX_SAFE_INTEGER, streaming: false, attachments: [] },
    phase: 'sending',
  } : undefined), [pending]);
  const busy = status === 'running' || status === 'waiting';
  const deliver = async (text: string) => {
    setPending({ text, at: Date.now(), had: saidBefore(text) });
    try { await webCall('chat.send', { id, text }); } catch (failure) { if (alive.current) setPending(null); throw failure; }
    void read();
  };
  const heldKey = `web-chat:${id}`;
  const held = useHeldMessages(heldKey, {
    ready: !busy && !sending && !!chat,
    deliver,
    onRestore: (value) => setDraft((current) => (current ? `${value}\n${current}` : value)),
    onError: (failure) => { if (alive.current) setSendError(reason(failure)); },
  });
  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    if (busy) { holdMessage(heldKey, text); setDraft(''); return; }
    setSending(true); setSendError(''); setDraft('');
    try {
      await deliver(text);
    } catch (failure) {
      if (alive.current) { setDraft((current) => (current ? `${text}\n${current}` : text)); setSendError(reason(failure)); }
    } finally {
      if (alive.current) setSending(false);
    }
  };
  const empty = !items.length && !pendingRow;
  return (
    <section className="web-agent" aria-label={title}>
      <Head title={title} meta={<>
        <span className={`web-state is-${status === 'running' ? 'working' : status === 'waiting' ? 'asking' : 'idle'}`}>{chatWords(status)}</span>
        {provider && <span>{agentDisplayName(provider)}</span>}
        {summary?.cwd && <span title={summary.cwd}>{leaf(summary.cwd)}</span>}
      </>} />
      <div className="web-tab-panel">
        <section className="chat-surface asg tile-chat web-conversation" aria-label={`${title} as a chat`}>
          <div className="chat-thread-layout">
            {empty
              ? <div className="tile-chat-empty">
                <MessageSquareText size={22} aria-hidden="true" />
                <h2>{!chat && !problem ? 'Loading the conversation…' : title}</h2>
                <p>{problem ? `The conversation could not be read: ${problem}` : 'A SpaleChat conversation. What you send here is sent there.'}</p>
              </div>
              : <ChatTranscript items={items} pending={pendingRow} status={status} onApprove={() => {}} bottomInset={12} receipts="answered" />}
            <div className="chat-thread-layout__composer">
              {status === 'waiting' && <p className="web-note">This chat waits for an answer to a question. Answer it in SpaleStudio.</p>}
              {status === 'error' && summary?.lastError && <p className="web-note">{summary.lastError}</p>}
              {sendError && <ErrorLine text={sendError} onClose={() => setSendError('')} />}
              <HeldMessages queue={held} canSendNow />
              <ChatComposer value={draft} onChange={setDraft} onSend={() => { void send(); }} sending={sending}
                sendDisabled={!draft.trim() || sending || !chat} placeholder={`Message ${title}…`} ariaLabel={`Message ${title}`} />
            </div>
          </div>
        </section>
      </div>
    </section>
  );
};

export const SwarmView: React.FC<{ id: string }> = ({ id }) => {
  const summary = useWeb((s) => s.swarms.find((swarm) => swarm.workspaceId === id) ?? null);
  const sessions = useWeb((s) => s.sessions);
  const { value: swarm, problem, read } = useRead<RemoteSwarm>('swarm.read', id, 'swarm');
  const name = swarm?.name || summary?.name || 'Swarm';
  const status = swarm?.status ?? summary?.status ?? 'idle';
  const agents = swarm?.agents ?? summary?.agents ?? [];
  const items = useMemo(() => (swarm ? swarmChatItems(swarm) : []), [swarm]);
  const [target, setTarget] = useState('all');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [stopping, setStopping] = useState(false);
  const [acting, setActing] = useState(false);
  const [actProblem, setActProblem] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (target !== 'all' && !agents.some((agent) => agent.id === target)) setTarget('all'); }, [agents, target]);
  const targets: ChipRow[] = [
    { id: 'all', title: '@all', detail: 'every agent' },
    ...agents.map((agent) => ({ id: agent.id, title: `@${agent.label}`, detail: agent.role })),
  ];
  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true); setSendError('');
    try {
      await webCall('swarm.send', { id, target, text });
      if (alive.current) setDraft('');
      void read();
    } catch (failure) {
      if (alive.current) setSendError(reason(failure));
    } finally {
      if (alive.current) setSending(false);
    }
  };
  const act = async (method: 'swarm.stop' | 'swarm.resume') => {
    setActing(true); setActProblem('');
    try {
      await webCall(method, { id });
      if (alive.current) setStopping(false);
      void read();
    } catch (failure) {
      if (alive.current) { if (method === 'swarm.stop') setActProblem(reason(failure)); else setSendError(reason(failure)); }
    } finally {
      if (alive.current) setActing(false);
    }
  };
  const running = status === 'active';
  return (
    <section className="web-agent" aria-label={name}>
      <Head title={name} meta={<>
        <span className={`web-state is-${running ? 'working' : 'idle'}`}>{swarmWords(status)}</span>
        {(swarm?.rootPath || summary?.rootPath) && <span title={swarm?.rootPath || summary?.rootPath}>{leaf(swarm?.rootPath || summary?.rootPath || '')}</span>}
      </>}>
        {running
          ? <button type="button" className="web-button" disabled={acting} onClick={() => { setActProblem(''); setStopping(true); }}><Square size={12} aria-hidden="true" />Stop</button>
          : <button type="button" className="web-button" disabled={acting || !swarm} onClick={() => { void act('swarm.resume'); }}><Play size={12} aria-hidden="true" />Resume</button>}
      </Head>
      {(swarm?.goal || summary?.goal) && <p className="web-swarm-goal">{swarm?.goal || summary?.goal}</p>}
      {agents.length > 0 && <ul className="web-swarm-agents" aria-label="Swarm agents">
        {agents.map((agent) => {
          const session = agent.sessionId ? sessions.find((one) => one.id === agent.sessionId) : undefined;
          const inner = <><Users size={12} aria-hidden="true" /><strong>{agent.label}</strong><span>{agent.role}</span><span className="web-quiet">{agent.status}</span></>;
          return <li key={agent.id}>{session
            ? <button type="button" className="web-swarm-agent" title={`Open ${agent.label}`} onClick={() => openAgent(session.id)}>{inner}</button>
            : <span className="web-swarm-agent">{inner}</span>}</li>;
        })}
      </ul>}
      <div className="web-tab-panel">
        <section className="chat-surface asg tile-chat web-conversation" aria-label={`${name} messages`}>
          <div className="chat-thread-layout">
            {!items.length
              ? <div className="tile-chat-empty">
                <MessageSquareText size={22} aria-hidden="true" />
                <h2>{!swarm && !problem ? 'Loading the Swarm…' : name}</h2>
                <p>{problem ? `The Swarm could not be read: ${problem}` : 'No messages yet. What you send here goes to the agents you address.'}</p>
              </div>
              // The Swarm's state is in its header: a transcript that works would count from the last message sent to it.
              : <ChatTranscript items={items} status="idle" onApprove={() => {}} bottomInset={12} />}
            <div className="chat-thread-layout__composer">
              {sendError && <ErrorLine text={sendError} onClose={() => setSendError('')} />}
              <ChatComposer value={draft} onChange={setDraft} onSend={() => { void send(); }} sending={sending}
                sendDisabled={!draft.trim() || sending || !swarm} placeholder="Direct the Swarm…" ariaLabel="Direct the Swarm"
                controls={<ChipSelect label="Send to" value={target} rows={targets} icon={<Users size={12} />} panelTitle="Send to" onSelect={setTarget} help="Send to" />} />
            </div>
          </div>
        </section>
      </div>
      {stopping && (
        <Confirm title="Stop this Swarm?" busy={acting} problem={actProblem}
          body="Every agent of it stops; what they did so far is kept, and Resume starts them again."
          confirmLabel="Stop" onCancel={() => setStopping(false)} onConfirm={() => { void act('swarm.stop'); }} />
      )}
    </section>
  );
};
