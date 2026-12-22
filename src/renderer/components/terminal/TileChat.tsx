import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { CircleAlert, MessageSquareText, RotateCw, SquareTerminal, X } from 'lucide-react';
import type { TerminalSession } from '../../../shared/types';
import type { ChatPendingSend } from '../../stores/chat-store';
import { AGENT_CLI_BY_ID } from '../../../shared/agent-clis';
import { terminalArchiveId } from '../../lib/terminal-io';
import { seedTileConversation, settingPrompt, subscribeTileConversations, tileConversation, tileTurnEndedAt, tileTurnRunning, watchTileConversations } from '../../lib/tile-conversation';
import { EARLIER_ID, modelInUse, tileChatItems, type HistoryMessage } from './tile-chat-items';
import { READS_HISTORY, useTileHandoff } from './tile-handoff';
import { swarmAgentIn, TileModelChips, tileModelAgent, tileProvider, tileSlashRows, useTileModel } from './tile-model';
import { ChatTranscript } from '../chat/ChatTranscript';
import { ChatComposer } from './chat-composer';
import { AgentChip, type AgentChoice } from './agent-menu';
import { AgentSpeed } from '../chat/AgentSpeed';
import { AccountChip } from '../chat/AccountChip';
import { useSwarmStore } from '../../stores/swarm-store';
import { onTerminalInput } from '../../lib/swarm/terminal-feed';
import { UsageLimitsChip } from '../chat/UsageLimits';
import { HeldMessages } from '../chat/HeldMessages';
import { TileAsk } from './TileAsk';
import { holdMessage, useHeldMessages } from '../../lib/held-messages';
import { ThreadsPanel, ThreadsShell } from '../chat/ChatThreads';
import { folderName, type ThreadPillKind } from '../chat/chat-threads-model';
import { useThreadMarks } from '../../lib/chat-thread-marks';
import { tileThreadKey, useTileThreads } from './tile-threads';
import { noteSaid, pastMessages, reportedMessages, subscribeTileReports } from '../../lib/tile-reports';
import { useRemotePastStore } from '../../lib/remote-past';
import { bringPast, followPast } from '../../lib/ssh-conversation';
import { useSshLaunchStore } from '../../lib/ssh-launch';
import { useTerminalRemoteStore } from '../../stores/terminal-remote-store';
import { useAgentLaunch } from '../../lib/agent-launch';
import { followAgentScreen } from '../../lib/agent-screen';
import { useLiveWork } from './use-live-work';
import { slashCommandName } from '../../../shared/cli-slash-commands';
import { slashShowsTerminal, useSlashRows, type SlashAgent } from '../../lib/cli-slash-commands';
import { useSlashMenu } from '../chat/slash-menu';
import { tr } from '../../lib/i18n-runtime';
import type { ComposerRow } from '../chat/chat-assist';
import './agent-session-gui.css';
import '../chat/chat-pane.css';


const UNREADABLE = /not supported|unsupported|unknown provider|no reader/i;
const turnedDown = new Set<string>();
const KEEP_MESSAGES = 800;
const FIRST_LOAD_PAGES = 80;
const RUNNING_POLL_MS = 1_000;
const QUIET_POLL_MS = 5_000;
const TURN_CHANGE_READS_MS = [0, 700, 2_500];
const TAKEN_UP_MS = 10_000;
const FIRST_SYNC_MS = [0, 250, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 6000];

const TileThreadView = React.lazy(() => import('./TileThreadView').then(module => ({ default: module.TileThreadView })));
const providerNameOf = (id: string): string => AGENT_CLI_BY_ID[id]?.name ?? id;
const NOTHING_FOLDED: Record<string, true> = {};

export interface TileChatProps {
  session: TerminalSession;
  visible: boolean;
  asking: boolean;
  onSend: (text: string) => Promise<void>;
  onInterrupt: () => void;
  onShowTerminal: () => void;
  onSwitchCli?: (choice: AgentChoice) => void;
}

export const TileChat: React.FC<TileChatProps> = ({ session, visible, asking, onSend, onInterrupt, onShowTerminal, onSwitchCli }) => {
  const remoteCli = useSshLaunchStore((state) => state.cliBySession[session.id]);
  const remoteEntry = useTerminalRemoteStore((state) => state.byId[session.id]);
  const provider = tileProvider(session, remoteCli);
  const providerName = AGENT_CLI_BY_ID[provider]?.name ?? provider;
  const remoteName = remoteEntry ? (remoteEntry.seen.host || remoteEntry.remote.host || 'the other computer') : '';
  const archive = terminalArchiveId(session.id) ?? session.archiveId;
  useEffect(() => { watchTileConversations(); }, []);
  const nativeId = useSyncExternalStore(subscribeTileConversations,
    () => tileConversation(session.id, archive, provider), () => tileConversation(session.id, archive, provider));
  const turnRunning = useSyncExternalStore(subscribeTileConversations,
    () => tileTurnRunning(session.id, archive, provider), () => tileTurnRunning(session.id, archive, provider));
  const turnEndedAt = useSyncExternalStore(subscribeTileConversations,
    () => tileTurnEndedAt(session.id, archive, provider), () => tileTurnEndedAt(session.id, archive, provider));
  const [messages, setMessages] = useState<HistoryMessage[]>([]);
  const [refused, setRefused] = useState(() => turnedDown.has(provider));
  const reported = !!remoteEntry || !READS_HISTORY.has(provider) || refused;
  const reports = useSyncExternalStore(subscribeTileReports, () => reportedMessages(session.id, archive), () => reportedMessages(session.id, archive));
  // What was said to an agent on another computer is brought from there (lib/ssh-conversation.ts).
  const past = useSyncExternalStore(subscribeTileReports, () => pastMessages(session.id, archive), () => pastMessages(session.id, archive));
  const pastState = useRemotePastStore((state) => state.byId[session.id]);
  const followed = visible && remoteCli === 'claude';
  useEffect(() => (followed ? followPast(session.id) : undefined), [followed, session.id]);
  const [loaded, setLoaded] = useState(false);
  const [readError, setReadError] = useState('');
  const [running, setRunning] = useState(false);
  const [draft, setDraft] = useState('');
  /** A message on its way: `sent` once the agent's terminal has it, `had` how often the conversation said the same before. */
  const [pending, setPending] = useState<{ text: string; at: number; sent: boolean; had: number } | null>(null);
  const [sendError, setSendError] = useState('');
  const cursor = useRef<string | undefined>(undefined);
  const reading = useRef(false);
  const again = useRef<'start' | 'more' | null>(null);
  const alive = useRef(true);
  const shown = useRef(visible);
  shown.current = visible;
  const synced = useRef(false);
  const firstSync = useRef<{ timer?: ReturnType<typeof setTimeout> } | null>(null);
  const showing = useRef<string | null>(null);
  showing.current = nativeId ? `${provider}\u0000${nativeId}` : null;
  const stopFirstSync = useCallback(() => {
    if (firstSync.current?.timer) clearTimeout(firstSync.current.timer);
    firstSync.current = null;
  }, []);
  useEffect(() => { alive.current = true; return () => { alive.current = false; stopFirstSync(); }; }, [stopFirstSync]);

  useEffect(() => {
    if (!archive || nativeId) return undefined;
    let stop = false;
    void window.spalestudio.agentSessionHistory?.('get', { id: archive }).then(result => {
      const entry = result?.entry;
      if (!stop && entry?.id === archive && entry.provider === provider) seedTileConversation(session.id, archive, provider, entry.nativeSessionId);
    }).catch(() => { });
    return () => { stop = true; };
  }, [session.id, archive, provider, nativeId]);

  const refresh = useCallback(async (fromStart = false) => {
    if (!nativeId || reported) return;
    const conversation = `${provider}\u0000${nativeId}`;
    if (reading.current) { again.current = fromStart || again.current === 'start' ? 'start' : 'more'; return; }
    reading.current = true;
    try {
      let next = fromStart ? undefined : cursor.current;
      const fresh: HistoryMessage[] = [];
      for (let page = 0; page < (fromStart ? FIRST_LOAD_PAGES : 8); page++) {
        const result = await window.spalestudio.providerHistoryRead({ provider, id: nativeId, live: true, ...(next ? { cursor: next } : {}) });
        fresh.push(...(result.messages ?? []));
        if (result.nextCursor) next = result.nextCursor;
        if (!result.more) break;
      }
      if (!alive.current || showing.current !== conversation) return;
      cursor.current = next;
      if (fresh.length) synced.current = true;
      setReadError('');
      setMessages(previous => {
        const base = fromStart ? [] : previous;
        const seen = new Set(base.map(message => message.id));
        const merged = [...base, ...fresh.filter(message => !seen.has(message.id))];
        return merged.length > KEEP_MESSAGES ? merged.slice(-KEEP_MESSAGES) : merged;
      });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      if (UNREADABLE.test(why)) turnedDown.add(provider);
      if (alive.current && showing.current === conversation) { if (UNREADABLE.test(why)) setRefused(true); else setReadError(why); }
    } finally {
      reading.current = false;
      if (alive.current && showing.current === conversation) setLoaded(true);
      const queued = again.current;
      again.current = null;
      if (queued && alive.current) void latest.current(queued === 'start');
    }
  }, [nativeId, provider, reported]);
  const latest = useRef(refresh);
  latest.current = refresh;

  const startFirstSync = useCallback((after = false) => {
    if (!nativeId || reported || synced.current || !shown.current || !alive.current) return;
    stopFirstSync();
    const run: { timer?: ReturnType<typeof setTimeout> } = {};
    firstSync.current = run;
    let step = after ? 1 : 0;
    const tick = () => {
      if (firstSync.current !== run) return;
      if (synced.current || !shown.current || !alive.current) { stopFirstSync(); return; }
      void latest.current(cursor.current === undefined).finally(() => {
        if (firstSync.current !== run) return;
        step += 1;
        if (synced.current || step >= FIRST_SYNC_MS.length) { firstSync.current = null; return; }
        run.timer = setTimeout(tick, FIRST_SYNC_MS[step]);
      });
    };
    run.timer = setTimeout(tick, FIRST_SYNC_MS[step]);
  }, [nativeId, reported, stopFirstSync]);
  const latestStart = useRef(startFirstSync);
  latestStart.current = startFirstSync;

  useEffect(() => {
    cursor.current = undefined; synced.current = false; stopFirstSync();
    setMessages([]); setReadError(''); setLoaded(false);
    void refresh(true).finally(() => { latestStart.current(true); });
  }, [refresh, stopFirstSync]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = window.spalestudio.onClaudeHookEvent?.(({ agentId, event }) => {
      if (String(agentId ?? '').split('.')[0] !== session.id || event.parent_session_id) return;
      if (!archive || event.spale_archive_id !== archive) return;
      if ((typeof event.cli === 'string' ? event.cli : event.agent) !== provider) return;
      const name = String(event.hook_event_name ?? '');
      if (name === 'UserPromptSubmit' && !settingPrompt(event)) setRunning(true);
      if (name === 'Stop' || name === 'StopFailure' || name === 'SessionEnd' || name === 'Interrupt') setRunning(false);
      if (timer) clearTimeout(timer);
      timer = synced.current ? setTimeout(() => { void latest.current(); }, 250)
        : setTimeout(() => { latestStart.current(); }, 0);
    });
    return () => { off?.(); if (timer) clearTimeout(timer); };
  }, [session.id, archive, provider]);

  const busy = session.isActive !== false && (running || turnRunning);
  const reads = !reported && session.isActive !== false;
  const hurried = busy || !!pending;
  useEffect(() => {
    if (!visible || !reads) return undefined;
    const timer = setInterval(() => { if (synced.current || hurried) void latest.current(); }, hurried ? RUNNING_POLL_MS : QUIET_POLL_MS);
    return () => clearInterval(timer);
  }, [visible, reads, hurried]);
  useEffect(() => { if (turnEndedAt) setRunning(false); }, [turnEndedAt]);
  const turnWas = useRef(turnRunning);
  useEffect(() => {
    if (turnWas.current === turnRunning) return undefined;
    turnWas.current = turnRunning;
    if (!shown.current) return undefined;
    const timers = TURN_CHANGE_READS_MS.map(wait => setTimeout(() => { if (synced.current) void latest.current(); else latestStart.current(); }, wait));
    return () => { for (const timer of timers) clearTimeout(timer); };
  }, [turnRunning]);
  useEffect(() => (visible ? followAgentScreen(session.id) : undefined), [visible, session.id]);
  useEffect(() => {
    if (!visible) { stopFirstSync(); return; }
    if (reading.current) return;
    if (synced.current) void refresh(); else startFirstSync();
  }, [visible, refresh, startFirstSync, stopFirstSync]);
  // A line finished in the agent's own terminal may be a command it answers at once, with no turn and no hook
  // (a model or effort change): the conversation is read again once it has had time to write its reply.
  useEffect(() => {
    if (!visible) return undefined;
    let timers: ReturnType<typeof setTimeout>[] = [];
    const off = onTerminalInput((id, data) => {
      if (id !== session.id || !(data.includes('\r') || data.includes('\n'))) return;
      for (const timer of timers) clearTimeout(timer);
      timers = [700, 2_500].map(wait => setTimeout(() => { if (synced.current) void latest.current(); }, wait));
    });
    return () => { off(); for (const timer of timers) clearTimeout(timer); };
  }, [visible, session.id]);

  const handoff = useTileHandoff(session.id);
  const said = useMemo<HistoryMessage[]>(() => {
    if (!reported) return messages;
    const all: readonly HistoryMessage[] = past ?? reports;
    const cut = handoff?.splitAfter ? all.findIndex(message => message.id === handoff.splitAfter) : -1;
    const shown = all.slice(cut + 1);
    return past ? shown : shown.map((message) => ({ id: message.id, role: message.role, text: message.text }));
  }, [reported, reports, past, messages, handoff?.splitAfter]);
  const items = useMemo(() => tileChatItems(said, session.cwd, {
    agent: providerName, ...(handoff ? { earlier: { from: handoff.from, to: handoff.to, messages: handoff.earlier } } : {}),
  }), [said, session.cwd, providerName, handoff]);
  const saidBefore = (text: string) => items.filter(item => item.kind === 'user' && !item.id.startsWith(EARLIER_ID) && item.text === text.trim()).length;
  useEffect(() => {
    // It stays "not read yet" for as long as the agent works without taking it in.
    if (pending && (saidBefore(pending.text) > pending.had || (pending.sent && !busy && Date.now() - pending.at > 60_000))) setPending(null);
  }, [items, pending, busy]);
  const pendingRow = useMemo<ChatPendingSend | undefined>(() => pending ? {
    item: { id: 'tile-pending', kind: 'user', text: pending.text, createdAt: pending.at, seq: Number.MAX_SAFE_INTEGER, streaming: false, attachments: [] },
    phase: pending.sent ? 'sent' : 'sending',
  } : undefined, [pending]);

  const [sending, setSending] = useState(false);
  const takenUp = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => { if (takenUp.current) clearTimeout(takenUp.current); }, []);
  const away = !!remoteEntry || !!remoteCli;
  const launch = useAgentLaunch(session.id, away);
  // An answer given before the agent's process now running started was another run's (`started`, this computer's clock).
  const started = launch?.started;
  const inUse = useMemo(() => (reported ? null : modelInUse(messages, started)), [reported, messages, started]);
  // The account an agent runs on is chosen by the scope it was started in: a Swarm agent's is its own, a tile's is its archive.
  const swarmAgent = useSwarmStore(state => swarmAgentIn(state.swarms, session.id));
  const tileModel = useTileModel({ ...tileModelAgent(session, { archive, remoteCli, remote: remoteEntry, launch, swarmAgent }), inUse,
    idle: !busy && !asking && !sending && session.isActive !== false, send: onSend, onError: setSendError, showTerminal: onShowTerminal });
  const slashAgent = useMemo<SlashAgent>(() => ({ cli: provider, cwd: session.cwd ?? '', local: !remoteEntry && !remoteCli }), [provider, session.cwd, remoteEntry, remoteCli]);
  const slashAgents = useMemo(() => [slashAgent], [slashAgent]);
  const cliRows = useSlashRows(slashAgents, draft.startsWith('/'));
  const surface = useRef<HTMLElement>(null);
  const chipOf = (row: ComposerRow) => surface.current?.querySelector<HTMLButtonElement>(`.asg-composer .asg-chip[aria-label="${CSS.escape(tr(row.id === 'effort' ? 'Reasoning effort' : 'Model'))}"]:not(:disabled)`);
  const slashRows = useMemo(() => tileSlashRows(cliRows, tileModel.supported, tileModel.models.length > 0, tileModel.efforts.length > 0),
    [cliRows, tileModel.supported, tileModel.models.length, tileModel.efforts.length]);
  const slash = useSlashMenu({ text: draft, onText: setDraft, rows: slashRows, disabled: !session.isActive, onRun: row => chipOf(row)?.click() });
  const deliver = async (text: string) => {
    const command = slashCommandName(text);
    const shows = !reported && !command;
    if (shows) setPending({ text, at: Date.now(), sent: false, had: saidBefore(text) });
    try { await onSend(text); } catch (error) { if (alive.current) setPending(null); throw error; }
    if (command && slashShowsTerminal(slashAgent, text)) onShowTerminal();
    if (reported) { noteSaid(session.id, archive, text); return; }
    if (!alive.current || command) return;
    setPending(current => current && current.text === text ? { ...current, at: Date.now(), sent: true } : current);
    setRunning(true);
    if (takenUp.current) clearTimeout(takenUp.current);
    takenUp.current = setTimeout(() => { if (alive.current && !tileTurnRunning(session.id, archive, provider)) setRunning(false); }, TAKEN_UP_MS);
    if (!synced.current) latestStart.current();
  };
  const heldKey = `tile:${session.id}`;
  const held = useHeldMessages(heldKey, {
    ready: !busy && !asking && !sending && session.isActive !== false && !tileModel.queued,
    deliver,
    onRestore: value => setDraft(current => current ? `${value}\n${current}` : value),
    onError: error => { if (alive.current) setSendError(error instanceof Error ? error.message : String(error)); },
  });
  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    if (busy || asking) { holdMessage(heldKey, text); setDraft(''); return; }
    setSending(true); setSendError(''); setDraft('');
    try {
      await deliver(text);
    } catch (error) {
      if (!alive.current) return;
      setDraft(current => current ? `${text}\n${current}` : text);
      setSendError(error instanceof Error ? error.message : String(error));
    } finally {
      if (alive.current) setSending(false);
    }
  };

  const status = asking ? 'waiting' : busy ? 'running' : 'idle';
  const { items: liveItems, work: screenWork } = useLiveWork(session.id, items, status);
  const empty = !items.length && !pendingRow;

  const [threadsOpen, setThreadsOpen] = useState(false);
  const [folded, setFolded] = useState(NOTHING_FOLDED);
  const [viewing, setViewing] = useState<{ id: string; title: string; cwd: string } | null>(null);
  const livePill: ThreadPillKind | null = session.isActive === false ? null : asking ? 'approval' : busy ? 'working' : 'live';
  const threads = useTileThreads({ provider, cwd: session.cwd ?? '', liveId: nativeId, live: livePill, open: threadsOpen && visible });
  const openThread = (id: string) => {
    setThreadsOpen(false);
    if (id === nativeId) {
      setViewing(null);
      window.requestAnimationFrame(() => surface.current?.querySelector<HTMLTextAreaElement>('textarea:not(:disabled)')?.focus({ preventScroll: true }));
      return;
    }
    const row = threads.rows.find(candidate => candidate.id === id);
    setViewing({ id, title: row?.title || 'Conversation', cwd: row?.cwd || session.cwd || '' });
  };
  const where = session.cwd ? folderName(session.cwd) : '';
  const who = session.name || providerName;
  if (reported) {
    return (
      <section ref={surface} className="chat-surface asg tile-chat" hidden={!visible} aria-label={`${who} as a chat`} data-tile-chat="reports">
        <div className="chat-thread-layout">
          {empty
            ? <div className="tile-chat-empty">
              <MessageSquareText size={22} aria-hidden="true" />
              <h2>{pastState?.state === 'loading' ? 'Loading the conversation…' : `Talk to ${who}`}</h2>
              <p>{pastState?.state === 'loading' ? `Bringing it from ${remoteName || 'the other computer'}. A long one over a slow connection can take a minute.`
                : pastState?.state === 'failed' ? `The conversation could not be brought from ${remoteName || 'the other computer'}. What you send here and its final answers still show.`
                : pastState ? `The same agent as in the terminal, on ${remoteName || 'the other computer'}.`
                : remoteName
                ? `${providerName} runs on ${remoteName}, so its conversation stays on that computer. This shows what you send here and its final answers; everything else is in its terminal.`
                : `${providerName} does not share its conversation with SpaleStudio, so this shows what you send here and its final answers. Everything else is in its terminal.`}</p>
              <div className="tile-chat-acts">
                {pastState?.state === 'failed' && <button type="button" className="tile-chat-terminal" onClick={() => void bringPast(session.id)}><RotateCw size={13} aria-hidden="true" /> Try again</button>}
                <button type="button" className="tile-chat-terminal" onClick={onShowTerminal}><SquareTerminal size={13} aria-hidden="true" /> Show terminal</button>
              </div>
            </div>
            : <ChatTranscript items={liveItems} status={status} onApprove={() => {}} bottomInset={12} work={screenWork} onInterrupt={onInterrupt} />}
          <div className="chat-thread-layout__composer">
            {asking && <TileAsk sessionId={session.id} who={who} onShowTerminal={onShowTerminal} />}
            {sendError && <div className="chat-inline-error" role="alert">
              <CircleAlert size={13} aria-hidden="true" /><span>{sendError}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setSendError('')}><X size={12} aria-hidden="true" /></button>
            </div>}
            <HeldMessages queue={held} canSendNow />
            {slash.menu}
            <ChatComposer value={draft} onChange={setDraft} onSend={() => { void send(); }} inputRef={slash.inputRef} onInputKeyDown={slash.onKey} onCaret={slash.onCaret}
              status={<><UsageLimitsChip cli={provider} scope={archive ?? undefined} busy={busy} compact /><AgentSpeed cli={provider} nativeId={nativeId} rootPath={session.cwd ?? ''} busy={busy} /></>}
              onStop={busy ? onInterrupt : undefined} sending={sending}
              sendDisabled={!draft.trim() || sending || !session.isActive}
              disabled={!session.isActive}
              placeholder={session.isActive ? `Message ${who}…` : 'This agent has stopped. Open the terminal to start it again.'}
              ariaLabel={`Message ${who}`}
              controls={<><AgentChip sessionId={session.id} provider={provider} providerName={providerName} computerId={remoteEntry || remoteCli ? session.ssh?.computer : undefined}
                onSwitch={(remoteEntry || remoteCli) && !session.ssh?.computer ? undefined : onSwitchCli} /><TileModelChips tile={tileModel} providerName={providerName} disabled={!session.isActive} /><AccountChip cli={provider} scope={archive ?? undefined} where="tile" /></>} />
          </div>
        </div>
      </section>
    );
  }
  return (
    <ThreadsShell layout="drawer" open={threadsOpen} onOpenChange={setThreadsOpen} label="Threads" rows={NO_ROWS} hidden={!visible}
      panel={<ThreadsPanel label="Threads" rows={threads.rows} selectedId={viewing?.id ?? nativeId} grouping="recent" collapsed={folded} providerLabel={providerNameOf}
        loading={threads.loading} error={threads.error} onRetry={threads.retry} more={threads.more} onMore={threads.loadMore}
        emptyText={`${providerName} has no saved conversations${where ? ` in ${where}` : ''} yet.`}
        note={`${providerName} conversations${where ? ` in ${where}` : ''}`} showFolder={!where}
        onOpen={openThread} onClose={() => setThreadsOpen(false)}
        onToggleGroup={key => setFolded(current => { const next = { ...current }; if (next[key]) delete next[key]; else next[key] = true; return next; })}
        onPin={id => useThreadMarks.getState().togglePin(tileThreadKey(provider, id))} />}>
    <section ref={surface} className="chat-surface asg tile-chat" hidden={!visible} aria-label={`${session.name || providerName} as a chat`}>
      {viewing
        ? <React.Suspense fallback={null}>
          <TileThreadView key={viewing.id} provider={provider} providerName={providerName} id={viewing.id} title={viewing.title} cwd={viewing.cwd} onBack={() => setViewing(null)} />
        </React.Suspense>
        : <div className="chat-thread-layout">
        {empty
          ? <div className="tile-chat-empty">
            <MessageSquareText size={22} aria-hidden="true" />
            <h2>{!loaded && nativeId ? 'Loading the conversation…' : `Talk to ${session.name || providerName}`}</h2>
            <p>{readError && !/not found/i.test(readError) ? `The conversation could not be read: ${readError}` : 'The same agent as in the terminal. Nothing here is saved as a chat.'}</p>
            <button type="button" className="tile-chat-terminal" onClick={onShowTerminal}><SquareTerminal size={13} aria-hidden="true" /> Show terminal</button>
          </div>
          : <ChatTranscript items={liveItems} pending={pendingRow} status={status} onApprove={() => {}} bottomInset={12} receipts="taken" work={screenWork} onInterrupt={onInterrupt} />}
        <div className="chat-thread-layout__composer">
          {asking && <TileAsk sessionId={session.id} who={session.name || providerName} onShowTerminal={onShowTerminal} />}
          {sendError && <div className="chat-inline-error" role="alert">
            <CircleAlert size={13} aria-hidden="true" /><span>{sendError}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setSendError('')}><X size={12} aria-hidden="true" /></button>
          </div>}
          <HeldMessages queue={held} canSendNow />
          {slash.menu}
          <ChatComposer value={draft} onChange={setDraft} onSend={() => { void send(); }} inputRef={slash.inputRef} onInputKeyDown={slash.onKey} onCaret={slash.onCaret}
            status={<><UsageLimitsChip cli={provider} scope={archive ?? undefined} busy={busy} compact /><AgentSpeed cli={provider} nativeId={nativeId} rootPath={session.cwd ?? ''} busy={busy} /></>}
            onStop={busy ? onInterrupt : undefined} sending={sending}
            sendDisabled={!draft.trim() || sending || !session.isActive}
            disabled={!session.isActive}
            placeholder={session.isActive ? `Message ${session.name || providerName}…` : 'This agent has stopped. Open the terminal to start it again.'}
            ariaLabel={`Message ${session.name || providerName}`}
            controls={<><AgentChip sessionId={session.id} provider={provider} providerName={providerName} computerId={remoteEntry || remoteCli ? session.ssh?.computer : undefined}
                onSwitch={(remoteEntry || remoteCli) && !session.ssh?.computer ? undefined : onSwitchCli} /><TileModelChips tile={tileModel} providerName={providerName} disabled={!session.isActive} /><AccountChip cli={provider} scope={archive ?? undefined} where="tile" /></>} />
        </div>
      </div>}
    </section>
    </ThreadsShell>
  );
};

const NO_ROWS: never[] = [];
