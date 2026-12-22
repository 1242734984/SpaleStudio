import type { TerminalSession } from '../../shared/types';
import { AGENT_CLIS, agentDisplayName, looksBusy } from '../../shared/agent-clis';
import { promptForTail, type AgentPrompt } from '../../shared/agent-prompt';
import { buildGridLayout, terminalInstances, useTerminalStore } from '../stores/terminal-store';
import { useNotificationStore, type SpaleNotification } from '../stores/notification-store';
import { ensureWorkspace, useOpenWorkspacesStore } from '../stores/open-workspaces-store';
import { useClosingWorkspacesStore } from '../stores/closing-workspaces-store';
import { spaceNameError, useEnhancedWorkspaceStore } from '../stores/enhanced-workspace-store';
import { useSwarmStore } from '../stores/swarm-store';
import { useTerminalRemoteStore } from '../stores/terminal-remote-store';
import { useSshLaunchStore } from './ssh-launch';
import { permissionScreen, providerForSession, swarmAgentForSession } from './permission-context';
import { followAgentScreen, useAgentScreenStore } from './agent-screen';
import { answerCurrentPrompt } from './permission-consent';
import { permissionWitnesses, promptFingerprint } from './permission-witness';
import { recentOutput, recentOutputAt, terminalArchiveId, terminalWasAttached } from './terminal-io';
import { pasteThenSubmit, writeTerminal } from './terminal-input';
import { seedTileConversation, tileConversation, tileTurnRunning, watchTileConversations } from './tile-conversation';
import { noteSaid, reportedMessages } from './tile-reports';
import { sendToTile, tileCanSend } from './tile-senders';
import { createAgentSession, createTerminalSession, resolveTerminalCwd } from './create-terminal-session';
import { startTerminalWithAdmission } from './resource-command';
import { detectShellsOnce } from './detected-shells';
import { activityTextForDisplay } from './swarm/activity-text';
import { startAgentTile, typeAtAgent } from './agent-tile';
import { permissionFields, spacePermissionFor, spacePermissionLaunch, type SpacePermission } from './agent-launch-options';
import { lastInformativeLine } from '../components/dashboard/dashboard-model';
import type { HistoryMessage } from '../components/terminal/tile-chat-items';
import { supportsNativeHistoryVerification } from './native-history-capabilities';
import { forgetOffscreenScreen, keepOffscreenScreen, offscreenScreenIds, offscreenTerminal } from './offscreen-screens';
import {
  FIRST_PROMPT_RETRY, OTHER_WORKSPACE_ID, REMOTE_PROTOCOL, SEND_ANOTHER_WAY,
  historyTranscript, listedSession, pickAnswer, promptFamily, ptyStarted, remoteSessionState, screenSaysWorking, terminalCommands, terminalTranscript, shownRemoteWorkspaces, reportedTranscript,
  screenTranscript, transcriptMark, transcriptPage,
  type RemoteItem, type RemoteLive, type RemoteSession, type RemoteSessionState, type RemoteWorkspace, type TerminalCommand,
} from './remote-sessions-model';

declare const __SPALE_RELEASE__: string;

type Params = Record<string, unknown>;
type Push = (conn: number, event: Record<string, unknown>) => void;
type Method = (p: Params, conn: number) => Promise<unknown> | unknown;

const str = (value: unknown, most = 20_000): string => (typeof value === 'string' ? value.slice(0, most) : '');
const sleep = (ms: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, ms); });

const PERMISSIONS: readonly SpacePermission[] = ['ask', 'edits', 'auto', 'skip'];
const KEEP_MESSAGES = 600;
const FIRST_READ_PAGES = 80;
const LATER_READ_PAGES = 8;
const FIRST_READ_TAIL_BYTES = 4 * 1024 * 1024;
const WORKING_READ_MS = 1_000;
const FOLLOWED_FOR_MS = 5 * 60_000;
const LIVE_SAID_MOST = 20_000;
const BUSY_OUTPUT_MS = 4_000;
const FRESH_SESSION_MS = 120_000;
const WATCH_EXPIRES_MS = 45_000;
const WATCH_TICK_MS = 1_000;
const SCREEN_EVENT_MS = 3_000;
const FIRST_PROMPT_TRIES = 60;
const FIRST_PROMPT_WAIT_MS = 1_500;
const TRANSCRIPT_READ_ROUNDS = 10;
const PANEL_GRACE_MS = 2_500;
const CREATE_WAIT_MS = 8_000;
const HEADLESS_COLS = 120;
const HEADLESS_ROWS = 40;
const SCREEN_SETTLE_MS = 400;
const TERMINAL_SCROLLBACK = 3_000;
const TERMINAL_SCAN_ROWS = 3_000;
const ANSWER_TRIES = 8;
const ANSWER_RETRY_MS = 350;
const UNREADABLE = /not supported|unsupported|unknown provider|no reader/i;
const namesItsConversation = (cli: string): boolean => cli === 'claude';

interface Conversation {
  key: string;
  messages: HistoryMessage[];
  seen: Map<string, string | null>;
  cursor?: string;
  more: boolean;
  read: boolean;
  readAt: number;
  reading: Promise<void> | null;
  built?: { messages: HistoryMessage[]; live: boolean; cwd: string; view: { items: RemoteItem[]; activity: string | null } };
}

interface TranscriptView { source: 'history' | 'reports' | 'screen' | 'terminal'; conversation: string; items: RemoteItem[]; activity: string | null }

const conversations = new Map<string, Conversation>();
const madeHeadless = new Set<string>();
const listed = (session: TerminalSession): boolean => listedSession(session) || madeHeadless.has(session.id);
const terminalReads = new Map<string, { stamp: string; commands: TerminalCommand[] | null }>();
const terminalSeen = new Map<string, Map<string, string | null>>();
const namedConversations = new Map<string, { cli: string; nativeId: string }>();
const refusedProviders = new Set<string>();
const seededArchives = new Set<string>();

function release(): string | null {
  try { return typeof __SPALE_RELEASE__ === 'string' ? __SPALE_RELEASE__.replace(/^spalestudio@/, '') : null; } catch { return null; }
}

function sessionNamed(sessionId: unknown): TerminalSession {
  const id = str(sessionId, 200);
  const session = useTerminalStore.getState().sessions.find((s) => s.id === id && listed(s));
  if (!session) throw new Error('That session is not here any more.');
  return session;
}

function cliOf(session: TerminalSession): string | null {
  const cli = useSshLaunchStore.getState().cliBySession[session.id] ?? providerForSession(session.id);
  return cli && cli !== 'unknown' ? cli : null;
}

const archiveOf = (session: TerminalSession): string | undefined => terminalArchiveId(session.id) ?? session.archiveId;
const kindOf = (session: TerminalSession): 'agent' | 'terminal' => (session.type === 'agent' || cliOf(session) ? 'agent' : 'terminal');

function pendingPrompts(): Map<string, SpaleNotification> {
  const { notifications, toastQueue, history } = useNotificationStore.getState();
  const asking = new Map<string, SpaleNotification>();
  for (const notice of [...history, ...toastQueue, ...notifications]) {
    if (!notice.sessionId || !notice.prompt || !notice.promptId) continue;
    const earlier = asking.get(notice.sessionId);
    if (!earlier || earlier.timestamp <= notice.timestamp) asking.set(notice.sessionId, notice);
  }
  return asking;
}

function screenText(sessionId: string): string {
  return permissionScreen(sessionId) ?? recentOutput(sessionId).slice(-8000);
}

function promptOnScreen(sessionId: string, cli: string | null): boolean {
  const screen = screenText(sessionId);
  return !screen.trim() || promptForTail(screen, cli) !== null;
}

function offscreenPrompt(sessionId: string, cli: string | null): AgentPrompt | null {
  if (!offscreenTerminal(sessionId) || terminalInstances.has(sessionId)) return null;
  const screen = permissionScreen(sessionId);
  const prompt = screen ? promptForTail(screen, cli) : null;
  return prompt?.options.length ? prompt : null;
}

function askedPrompt(session: TerminalSession, prompts: Map<string, SpaleNotification>): AgentPrompt | null {
  const noticed = prompts.get(session.id)?.prompt;
  if (noticed?.options.length) return noticed;
  return offscreenPrompt(session.id, cliOf(session)) ?? noticed ?? null;
}

function terminalBuffer(sessionId: string): { lines: string[]; cursorRow: number | null } {
  const term = terminalInstances.get(sessionId) ?? offscreenTerminal(sessionId);
  if (!term) return { lines: recentOutput(sessionId).replace(/\r/g, '').split('\n'), cursorRow: null };
  const buffer = term.buffer.active;
  const cursorAt = buffer.baseY + buffer.cursorY;
  const lines: string[] = [];
  let cursorRow: number | null = null;
  for (let row = Math.max(0, buffer.length - TERMINAL_SCAN_ROWS); row < buffer.length; row++) {
    const line = buffer.getLine(row);
    const text = line?.translateToString(false) ?? '';
    if (line?.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
    if (row === cursorAt) cursorRow = lines.length - 1;
  }
  return { lines: lines.map((line) => line.trimEnd()), cursorRow };
}

function terminalCommandsOf(session: TerminalSession): TerminalCommand[] | null {
  const term = terminalInstances.get(session.id) ?? offscreenTerminal(session.id);
  const stamp = `${recentOutputAt(session.id) ?? 0}|${term ? `${term.buffer.active.length}:${term.buffer.active.baseY + term.buffer.active.cursorY}` : 'tail'}`;
  const known = terminalReads.get(session.id);
  if (known?.stamp === stamp) return known.commands;
  const buffer = terminalBuffer(session.id);
  const commands = terminalCommands(buffer.lines, buffer.cursorRow, promptFamily(session.shell));
  terminalReads.set(session.id, { stamp, commands });
  return commands;
}

function terminalSeenAt(session: TerminalSession): (id: string) => string | null {
  let seen = terminalSeen.get(session.id);
  const first = !seen;
  if (!seen) { seen = new Map(); terminalSeen.set(session.id, seen); }
  const stamp = !first || Date.now() - session.createdAt < FRESH_SESSION_MS ? new Date().toISOString() : null;
  const known = seen;
  return (id) => {
    if (!known.has(id)) known.set(id, stamp);
    return known.get(id) ?? null;
  };
}

function stateOf(session: TerminalSession, prompts: Map<string, SpaleNotification>): RemoteSessionState {
  const cli = cliOf(session);
  const agent = kindOf(session) === 'agent';
  const outputAt = recentOutputAt(session.id);
  const flowing = outputAt !== undefined && Date.now() - outputAt < BUSY_OUTPUT_MS;
  return remoteSessionState({
    ended: !session.isActive || session.runtimeState === 'ended' || session.launchState === 'failed',
    asking: agent && ((prompts.has(session.id) && promptOnScreen(session.id, cli)) || !!offscreenPrompt(session.id, cli)),
    turnRunning: agent ? !!cli && tileTurnRunning(session.id, archiveOf(session), cli) : !!terminalCommandsOf(session)?.at(-1)?.open,
    busyScreen: agent && flowing && (looksBusy(cli, recentOutput(session.id).slice(-1500)) || screenSaysWorking(screenText(session.id))),
  });
}

function transcriptView(session: TerminalSession, state: RemoteSessionState): TranscriptView {
  if (kindOf(session) === 'terminal') {
    const commands = terminalCommandsOf(session);
    if (commands) {
      const open = commands.at(-1)?.open ? commands.at(-1) : undefined;
      return {
        source: 'terminal', conversation: `terminal:${archiveOf(session) ?? session.id}`,
        items: terminalTranscript(commands, { at: terminalSeenAt(session), ...(open ? { screen: screenText(session.id), screenAt: recentOutputAt(session.id) } : {}) }),
        activity: open ? `Running ${open.command}`.slice(0, 120) : null,
      };
    }
  }
  const cli = cliOf(session);
  const archive = archiveOf(session);
  const nativeId = cli && archive ? tileConversation(session.id, archive, cli) : null;
  const cached = conversations.get(session.id);
  if (cached && cli && nativeId && cached.key === `${cli}:${nativeId}` && cached.messages.length) {
    const live = state === 'working';
    const cwd = session.cwd ?? '';
    if (!cached.built || cached.built.messages !== cached.messages || cached.built.live !== live || cached.built.cwd !== cwd) {
      cached.built = { messages: cached.messages, live, cwd, view: historyTranscript(cached.messages, { cwd: cwd || undefined, live, at: (id) => cached.seen.get(id) ?? null }) };
    }
    return { source: 'history', conversation: cached.key, ...cached.built.view };
  }
  const reports = reportedMessages(session.id, archive);
  if (reports.length) return { source: 'reports', conversation: `reports:${archive}`, items: reportedTranscript(reports), activity: null };
  return { source: 'screen', conversation: 'screen', items: screenTranscript(screenText(session.id), recentOutputAt(session.id)), activity: null };
}

const followed = new Map<string, { until: number; stop: () => void }>();

function follow(id: string): void {
  const had = followed.get(id);
  followed.set(id, { until: Date.now() + FOLLOWED_FOR_MS, stop: had?.stop ?? followAgentScreen(id) });
}

function unfollow(over: (id: string, until: number) => boolean): void {
  for (const [id, one] of [...followed]) if (over(id, one.until)) { followed.delete(id); one.stop(); }
}

function liveOf(session: TerminalSession, state: RemoteSessionState): RemoteLive | null {
  if (state !== 'working' || !followed.has(session.id)) return null;
  const screen = useAgentScreenStore.getState().byId[session.id];
  if (!screen?.work && !screen?.live) return null;
  return { ...screen.work, ...(screen.live?.doing ? { doing: screen.live.doing } : {}), ...(screen.live?.said ? { said: screen.live.said.slice(0, LIVE_SAID_MOST) } : {}) };
}

function activityOf(session: TerminalSession, state: RemoteSessionState, view: TranscriptView, live: RemoteLive | null): string | null {
  if (state !== 'working') return null;
  if (view.activity) return view.activity;
  if (live?.doing) return live.doing;
  if (view.source === 'history' || supportsNativeHistoryVerification(cliOf(session) ?? '')) return 'Thinking';
  const owned = swarmAgentForSession(session.id);
  return (owned && activityTextForDisplay(owned.agent.activityText)) || lastInformativeLine(screenText(session.id)) || 'Working';
}

async function nativeSessions(): Promise<Map<string, TerminalSession> | null> {
  const list = await Promise.resolve(window.spalestudio.terminalList?.()).catch(() => null);
  return Array.isArray(list) ? new Map(list.map((s) => [s.id, s])) : null;
}

function startedIn(native: Map<string, TerminalSession> | null, session: TerminalSession): boolean {
  return ptyStarted({ outputSeen: recentOutputAt(session.id) !== undefined, attached: terminalWasAttached(session.id), nativeListed: !!native, native: native?.get(session.id) });
}

function remoteSessionOf(session: TerminalSession, prompts: Map<string, SpaleNotification>, workspaceId: string | null, started: boolean): RemoteSession {
  const owned = swarmAgentForSession(session.id);
  const cli = cliOf(session);
  const state = stateOf(session, prompts);
  const asked = state === 'asking' ? askedPrompt(session, prompts) : null;
  const live = liveOf(session, state);
  return {
    id: session.id,
    historyKey: session.historyKey ?? null,
    name: session.name?.trim() || owned?.agent.label || (cli ? agentDisplayName(cli) : 'Terminal'),
    cliId: cli,
    kind: kindOf(session),
    cwd: session.cwd?.trim() || null,
    workspaceId,
    swarm: owned ? { id: owned.swarm.workspaceId, role: owned.agent.role } : null,
    started,
    state,
    activity: activityOf(session, state, transcriptView(session, state), live),
    question: asked?.question ?? null,
    questionDetail: asked?.detail ?? null,
    choices: asked?.options.map((option) => option.label) ?? [],
    choiceNotes: asked?.options.some((option) => option.description) ? asked.options.map((option) => option.description ?? '') : [],
    createdAt: new Date(session.createdAt || Date.now()).toISOString(),
    ...(live ? { live } : {}),
  };
}

async function snapshot(): Promise<{ sessions: RemoteSession[]; workspaces: RemoteWorkspace[]; live: TerminalSession[] }> {
  const native = await nativeSessions();
  const all = useTerminalStore.getState().sessions;
  const live = all.filter(listed);
  for (const id of [...conversations.keys()]) if (!all.some((s) => s.id === id)) conversations.delete(id);
  for (const id of [...namedConversations.keys()]) if (!all.some((s) => s.id === id)) namedConversations.delete(id);
  for (const id of offscreenScreenIds()) if (!all.some((s) => s.id === id) || terminalInstances.has(id)) forgetOffscreenScreen(id);
  for (const id of [...terminalReads.keys()]) if (!all.some((s) => s.id === id)) terminalReads.delete(id);
  for (const id of [...madeHeadless]) if (!all.some((s) => s.id === id)) madeHeadless.delete(id);
  for (const id of [...terminalSeen.keys()]) if (!all.some((s) => s.id === id)) terminalSeen.delete(id);
  const workspaces = shownRemoteWorkspaces({
    entries: useOpenWorkspacesStore.getState().entries,
    sessions: all,
    listed: new Set(live.map((s) => s.id)),
    currentWorkspaceId: useEnhancedWorkspaceStore.getState().currentWorkspaceId,
    swarmRoots: Object.fromEntries(Object.values(useSwarmStore.getState().swarms).map((s) => [s.workspaceId, s.rootPath])),
  }, useClosingWorkspacesStore.getState().names);
  const workspaceOf = new Map(workspaces.flatMap((w) => w.sessionIds.map((id) => [id, w.id] as const)));
  const prompts = pendingPrompts();
  return { sessions: live.map((s) => remoteSessionOf(s, prompts, workspaceOf.get(s.id) ?? null, startedIn(native, s))), workspaces, live };
}

async function historySource(session: TerminalSession): Promise<{ provider: string; nativeId: string } | null> {
  const provider = cliOf(session);
  const archive = archiveOf(session);
  if (!provider || !archive || !supportsNativeHistoryVerification(provider) || refusedProviders.has(provider) || useTerminalRemoteStore.getState().byId[session.id]) return null;
  const named = namedConversations.get(session.id);
  if (named?.cli === provider) seedTileConversation(session.id, archive, provider, named.nativeId);
  if (!tileConversation(session.id, archive, provider) && !seededArchives.has(archive)) {
    seededArchives.add(archive);
    const result = await window.spalestudio.agentSessionHistory?.('get', { id: archive }).catch(() => null);
    const entry = result?.entry;
    if (entry?.id === archive && entry.provider === provider) seedTileConversation(session.id, archive, provider, entry.nativeSessionId);
  }
  const nativeId = tileConversation(session.id, archive, provider);
  return nativeId ? { provider, nativeId } : null;
}

function readHistory(session: TerminalSession, source: { provider: string; nativeId: string }): Promise<void> {
  const key = `${source.provider}:${source.nativeId}`;
  let conversation = conversations.get(session.id);
  if (!conversation || conversation.key !== key) {
    conversation = { key, messages: [], seen: new Map(), more: false, read: false, readAt: 0, reading: null };
    conversations.set(session.id, conversation);
  }
  const target = conversation;
  if (target.reading) return target.reading;
  target.reading = (async () => {
    let next = target.cursor;
    let more = false;
    const fresh: HistoryMessage[] = [];
    for (let page = 0; page < (target.read ? LATER_READ_PAGES : FIRST_READ_PAGES); page++) {
      const result = await window.spalestudio.providerHistoryRead({ provider: source.provider, id: source.nativeId, live: true, ...(next ? { cursor: next } : { tail: FIRST_READ_TAIL_BYTES }) });
      fresh.push(...(result.messages ?? []));
      if (result.nextCursor) next = result.nextCursor;
      more = !!result.more;
      if (!more) break;
    }
    const known = new Set(target.messages.map((m) => m.id));
    const added = fresh.filter((m) => !known.has(m.id));
    const stamp = target.read || Date.now() - session.createdAt < FRESH_SESSION_MS ? new Date().toISOString() : null;
    for (const message of added) if (!target.seen.has(message.id)) target.seen.set(message.id, stamp);
    const merged = [...target.messages, ...added];
    target.messages = merged.length > KEEP_MESSAGES ? merged.slice(-KEEP_MESSAGES) : merged;
    if (target.seen.size > KEEP_MESSAGES * 2) {
      const kept = new Set(target.messages.map((m) => m.id));
      for (const id of [...target.seen.keys()]) if (!kept.has(id)) target.seen.delete(id);
    }
    target.cursor = next;
    target.more = more;
    target.read = true;
  })().catch((error) => {
    if (UNREADABLE.test(String((error as Error)?.message ?? error))) refusedProviders.add(source.provider);
  }).finally(() => {
    target.reading = null;
    target.readAt = Date.now();
  });
  return target.reading;
}

async function refreshTranscript(session: TerminalSession, rounds = 1): Promise<void> {
  const source = await historySource(session);
  if (!source) return;
  for (let round = 0; round < rounds; round++) {
    await readHistory(session, source);
    if (!conversations.get(session.id)?.more) return;
  }
}

function heardOnlyByReports(session: TerminalSession): boolean {
  const cli = cliOf(session);
  return !!useTerminalRemoteStore.getState().byId[session.id] || !cli || !supportsNativeHistoryVerification(cli) || refusedProviders.has(cli);
}

const launching = new Map<string, Promise<void>>();

const startsWithoutPanel = (session: TerminalSession): boolean => madeHeadless.has(session.id) || (!!session.background && !session.workspaceParked);

function ensureRunning(session: TerminalSession): Promise<void> {
  const running = launching.get(session.id);
  if (running) return running;
  const launch = (async () => {
    if (startedIn(await nativeSessions(), session) || terminalWasAttached(session.id)) return;
    const cli = cliOf(session);
    if (!startsWithoutPanel(session)) throw new Error('That tab has not started yet. Open it in SpaleStudio to start it.');
    if (!terminalInstances.has(session.id)) keepOffscreenScreen(session.id, HEADLESS_COLS, HEADLESS_ROWS, cli ? undefined : TERMINAL_SCROLLBACK);
    if (cli) await startAgentTile(session.id, cli);
    else await startTerminalWithAdmission(session.id, HEADLESS_COLS, HEADLESS_ROWS);
  })().finally(() => launching.delete(session.id));
  launching.set(session.id, launch);
  return launch;
}

function gridOnScreen(): boolean {
  const current = useEnhancedWorkspaceStore.getState().currentWorkspaceId;
  return useOpenWorkspacesStore.getState().entries.some((entry) => entry.contents.includes('terminals') && (entry.workspaceId ?? null) === current);
}

function showInGrid(sessionId: string): void {
  useTerminalStore.setState((state) => {
    const sessions = state.sessions.map((s) => (s.id === sessionId ? { ...s, background: false } : s));
    const visible = sessions.filter((s) => !s.background).map((s) => s.id);
    return { sessions, activeId: sessionId, layout: buildGridLayout(visible) };
  });
}

/** `asCommand`: a model or effort change the chips type, which is no message of the conversation. */
async function deliver(session: TerminalSession, text: string, asCommand = false): Promise<void> {
  await ensureRunning(session);
  if (kindOf(session) === 'terminal') { await pasteThenSubmit(session.id, text); return; }
  let typeAtIt = !tileCanSend(session.id);
  if (!typeAtIt) {
    try {
      await sendToTile(session.id, text);
    } catch (error) {
      if (!SEND_ANOTHER_WAY.test(String((error as Error)?.message ?? error))) throw error;
      typeAtIt = true;
    }
  }
  if (typeAtIt && await typeAtAgent(session.id, text) === 'skipped') throw new Error('The message did not reach the agent: it is not ready yet, or it is asking something.');
  if (!asCommand && heardOnlyByReports(session)) noteSaid(session.id, archiveOf(session), text);
}

/**
 * What lib/remote-agent.ts needs of an agent's session: the session itself, its state, what its own conversation
 * says it ran on (read as `session.transcript` reads it), and a way to type a chip's command to it.
 */
export const agentSessions = {
  named: sessionNamed,
  kind: kindOf,
  state: (session: TerminalSession): RemoteSessionState => stateOf(session, pendingPrompts()),
  /** Reads on in its own conversation, as `session.transcript` does. */
  read: (session: TerminalSession): Promise<void> => refreshTranscript(session),
  /**
   * Its conversation as far as SpaleStudio has read it, for the CLI `cli`; null when it is heard only by its
   * reports, or is not known yet.
   */
  messages(session: TerminalSession, cli: string): readonly HistoryMessage[] | null {
    if (cliOf(session) !== cli || heardOnlyByReports(session)) return null;
    const conversation = conversations.get(session.id);
    const archive = archiveOf(session);
    const nativeId = archive ? tileConversation(session.id, archive, cli) : null;
    return conversation && nativeId && conversation.key === `${cli}:${nativeId}` ? conversation.messages : null;
  },
  command: (session: TerminalSession, text: string): Promise<void> => deliver(session, text, true),
};

async function deliverFirstPrompt(sessionId: string, text: string): Promise<void> {
  for (let attempt = 0; attempt < FIRST_PROMPT_TRIES; attempt++) {
    const session = useTerminalStore.getState().sessions.find((s) => s.id === sessionId);
    if (!session?.isActive) return;
    if (!pendingPrompts().has(sessionId)) {
      try {
        await deliver(session, text);
        return;
      } catch (error) {
        if (!FIRST_PROMPT_RETRY.test(String((error as Error)?.message ?? error))) { console.warn('[remote] the first prompt was not sent:', error); return; }
      }
    }
    await sleep(FIRST_PROMPT_WAIT_MS);
  }
  console.warn('[remote] the first prompt was not sent: the agent never became ready');
}

async function answerOnScreen(session: TerminalSession, answer: string): Promise<void> {
  const first = offscreenPrompt(session.id, cliOf(session));
  if (!first) throw new Error('That question is no longer on screen. Read the session again.');
  await sleep(SCREEN_SETTLE_MS);
  const current = offscreenPrompt(session.id, cliOf(session));
  if (!current || promptFingerprint(current) !== promptFingerprint(first)) throw new Error('The question is still changing on screen. Read the session again.');
  const picked = pickAnswer(current, answer);
  if (typeof picked === 'string') throw new Error(picked);
  permissionWitnesses.forget(session.id);
  await writeTerminal(session.id, picked.keys);
  useNotificationStore.getState().clearPrompts(session.id);
}

async function answerNotice(notice: SpaleNotification, answer: string): Promise<void> {
  for (let attempt = 0; attempt < ANSWER_TRIES; attempt++) {
    let refusal = '';
    const result = await answerCurrentPrompt(notice, (current) => {
      const picked = pickAnswer(current, answer);
      if (typeof picked === 'string') { refusal = picked; return null; }
      return picked;
    }, (id) => permissionScreen(id) ?? recentOutput(id));
    if (result === 'sent') return;
    if (refusal) throw new Error(refusal);
    if (result === 'failed') throw new Error('The answer could not be confirmed. Read the session before answering again.');
    await sleep(ANSWER_RETRY_MS);
  }
  throw new Error('That question is no longer on screen. Read the session again.');
}

async function startNewSession(sessionId: string, shown: boolean): Promise<void> {
  if (shown) await sleep(PANEL_GRACE_MS);
  const session = useTerminalStore.getState().sessions.find((s) => s.id === sessionId);
  if (!session?.isActive) throw new Error('The new tab closed before it started.');
  await ensureRunning(session);
}

const closeQuietly = (sessionId: string): Promise<void> => useTerminalStore.getState().closeSessionAndWait(sessionId).catch(() => undefined);
const reason = (error: unknown): string => String((error as Error)?.message ?? error).replace(/^Error:\s*/, '');

interface SessionWatcher { renewed: number; sent: Map<string, string>; marks: Map<string, string>; markedAt: Map<string, number> }

const sessionWatchers = new Map<number, SessionWatcher>();
const hookTouched = new Set<string>();
let ticker: ReturnType<typeof setInterval> | null = null;
let hooksOff: (() => void) | null = null;

function refreshWatched(live: readonly TerminalSession[], sessions: readonly RemoteSession[]): void {
  const now = Date.now();
  for (const session of live) {
    const state = sessions.find((s) => s.id === session.id)?.state;
    const cached = conversations.get(session.id);
    const touched = hookTouched.delete(session.id);
    const due = (state === 'working' && (!cached || (!cached.reading && now - cached.readAt > WORKING_READ_MS)))
      || (!!cached?.more && !cached.reading);
    if ((touched && (cached || state === 'working')) || due) void refreshTranscript(session);
  }
}

function stopWatching(): void {
  if (sessionWatchers.size) return;
  if (ticker) clearInterval(ticker);
  ticker = null;
  unfollow(() => true);
  hooksOff?.();
  hooksOff = null;
  hookTouched.clear();
}

let ticking = false;

async function tick(push: Push): Promise<void> {
  if (ticking) return;
  ticking = true;
  try { await tickOnce(push); } finally { ticking = false; }
}

async function tickOnce(push: Push): Promise<void> {
  const now = Date.now();
  for (const [conn, watcher] of sessionWatchers) if (now - watcher.renewed > WATCH_EXPIRES_MS) sessionWatchers.delete(conn);
  if (!sessionWatchers.size) { stopWatching(); return; }
  const { sessions, live } = await snapshot();
  unfollow((id, until) => now > until || !live.some((one) => one.id === id));
  refreshWatched(live, sessions);
  const views = new Map(live.map((session) => {
    const state = sessions.find((s) => s.id === session.id)?.state ?? 'idle';
    const view = transcriptView(session, state);
    return [session.id, { mark: transcriptMark(view.conversation, view.items), cursor: transcriptPage(view.conversation, view.items, {}).cursor, screen: view.conversation === 'screen' }] as const;
  }));
  for (const [conn, watcher] of sessionWatchers) {
    for (const session of sessions) {
      const body = JSON.stringify(session);
      if (watcher.sent.get(session.id) !== body) {
        watcher.sent.set(session.id, body);
        push(conn, { kind: 'session', session });
      }
      const view = views.get(session.id);
      if (!view || watcher.marks.get(session.id) === view.mark) continue;
      const known = watcher.marks.has(session.id);
      if (known && view.screen && now - (watcher.markedAt.get(session.id) ?? 0) < SCREEN_EVENT_MS) continue;
      watcher.marks.set(session.id, view.mark);
      watcher.markedAt.set(session.id, now);
      if (known) push(conn, { kind: 'transcript', sessionId: session.id, cursor: view.cursor });
    }
    for (const id of [...watcher.sent.keys()]) {
      if (sessions.some((s) => s.id === id)) continue;
      watcher.sent.delete(id);
      watcher.marks.delete(id);
      watcher.markedAt.delete(id);
      push(conn, { kind: 'session-closed', sessionId: id });
    }
  }
}

function watchSessions(conn: number, push: Push): void {
  const existing = sessionWatchers.get(conn);
  if (existing) { existing.renewed = Date.now(); return; }
  sessionWatchers.set(conn, { renewed: Date.now(), sent: new Map(), marks: new Map(), markedAt: new Map() });
  if (!ticker) {
    watchTileConversations();
    hooksOff = window.spalestudio.onClaudeHookEvent?.(({ agentId }) => { hookTouched.add(String(agentId ?? '').split('.')[0]); }) ?? null;
    ticker = setInterval(() => { void tick(push); }, WATCH_TICK_MS);
  }
  void tick(push);
}

export function remoteSessionMethods(helpers: { push: Push; requireFolder: (path: string) => Promise<string>; features: () => string[] }): Record<string, Method> {
  return {
    'app.info': async () => {
      const named = await Promise.resolve(window.spalestudio.remoteControlInfo?.()).catch(() => null);
      const home = named?.user ? '' : await Promise.resolve(window.spalestudio.getHomePath()).catch(() => '');
      return {
        version: release(),
        computer: named?.computer || null,
        user: named?.user || str(home, 1000).split(/[\\/]/).filter(Boolean).pop() || null,
        platform: 'windows',
        protocol: REMOTE_PROTOCOL,
        features: helpers.features(),
      };
    },

    'workspaces.list': async () => ({ workspaces: (await snapshot()).workspaces }),

    'workspaces.rename': async (p) => {
      const wanted = str(p.workspaceId, 200).trim();
      const row = useOpenWorkspacesStore.getState().entries.find((entry) => entry.key === wanted);
      if (!row) throw new Error('That workspace is not open here.');
      const name = str(p.name, 60).trim();
      if (!name) throw new Error('Give it a name.');
      if (row.workspaceId) {
        const taken = spaceNameError(name, row.workspaceId);
        if (taken) throw new Error(taken);
        if (!(await useEnhancedWorkspaceStore.getState().renameWorkspace(row.workspaceId, name))) throw new Error('The new name could not be saved.');
      }
      useOpenWorkspacesStore.getState().rename(row.key, name);
      return { ok: true };
    },

    'workspaces.show': async (p) => {
      const wanted = str(p.workspaceId, 200).trim();
      const row = useOpenWorkspacesStore.getState().entries.find((entry) => entry.key === wanted);
      if (!row) throw new Error('That workspace is not open here.');
      if (!row.contents.includes('terminals')) throw new Error('That workspace has no terminals of its own.');
      if (!(await ensureWorkspace(row.workspaceId))) throw new Error('That workspace could not be brought to the screen.');
      useOpenWorkspacesStore.getState().activate(row.key);
      return { ok: true };
    },

    'sessions.list': async () => {
      watchTileConversations();
      return { sessions: (await snapshot()).sessions };
    },

    'session.transcript': async (p) => {
      watchTileConversations();
      const session = sessionNamed(p.sessionId);
      if (sessionWatchers.size && kindOf(session) === 'agent') follow(session.id);
      await refreshTranscript(session, TRANSCRIPT_READ_ROUNDS);
      const view = transcriptView(session, stateOf(session, pendingPrompts()));
      return transcriptPage(view.conversation, view.items, { after: str(p.after, 4000) || undefined, limit: p.limit });
    },

    'session.send': async (p) => {
      const session = sessionNamed(p.sessionId);
      const text = str(p.text);
      if (!text.trim()) throw new Error('Write something to send.');
      const state = stateOf(session, pendingPrompts());
      if (state === 'ended') throw new Error('That session has ended.');
      if (state === 'asking') throw new Error('The agent is waiting for an answer. Answer it first (session.answer).');
      await deliver(session, text);
      return { ok: true };
    },

    'session.answer': async (p) => {
      const session = sessionNamed(p.sessionId);
      const answer = str(p.answer, 2000).trim();
      if (!answer) throw new Error('Say the answer: yes, no, always, or one of the choices.');
      const prompts = pendingPrompts();
      if (stateOf(session, prompts) !== 'asking') throw new Error('The agent is not asking anything right now.');
      const notice = prompts.get(session.id);
      if (notice?.promptError) throw new Error(notice.promptError);
      if (offscreenPrompt(session.id, cliOf(session))) await answerOnScreen(session, answer);
      else if (notice) await answerNotice(notice, answer);
      else throw new Error('The agent is not asking anything right now.');
      return { ok: true };
    },

    'session.interrupt': async (p) => {
      const session = sessionNamed(p.sessionId);
      if (!session.isActive) throw new Error('That session has ended.');
      await writeTerminal(session.id, kindOf(session) === 'agent' ? '\x1b' : '\x03');
      return { ok: true };
    },

    'session.create': async (p) => {
      const kind = str(p.kind, 20).trim() || 'agent';
      if (kind !== 'agent' && kind !== 'terminal') throw new Error('kind is "agent" or "terminal".');
      const cli = str(p.cli, 60).trim();
      if (kind === 'agent' && !AGENT_CLIS.some((c) => c.id === cli)) throw new Error('Name an agent CLI this computer knows.');
      const shells = kind === 'terminal' ? await detectShellsOnce() : [];
      const wantedShell = str(p.shell, 200).trim();
      const shell = wantedShell ? shells.find((s) => s.id === wantedShell) : shells.find((s) => s.isDefault) ?? shells[0];
      if (kind === 'terminal' && wantedShell && !shell) throw new Error('That shell is not on this computer. create.options lists them.');
      const wanted = str(p.workspaceId, 200).trim();
      let folder = str(p.cwd, 1000).trim();
      if (wanted && wanted !== OTHER_WORKSPACE_ID) {
        const rows = useOpenWorkspacesStore.getState().entries;
        const row = rows.find((entry) => entry.key === wanted);
        if (!row) throw new Error('That workspace is not open here.');
        const current = useEnhancedWorkspaceStore.getState().currentWorkspaceId;
        const onScreen = row.contents.includes('terminals') && (row.workspaceId ?? null) === current;
        if (!onScreen) throw new Error('New tabs open in the workspace on screen. Open that workspace in SpaleStudio first.');
        folder ||= (await snapshot()).workspaces.find((w) => w.id === row.key)?.path ?? '';
      }
      const cwd = await helpers.requireFolder(folder || await resolveTerminalCwd());
      const name = str(p.name, 80).trim();
      const shown = gridOnScreen();
      const nativeId = kind === 'agent' && namesItsConversation(cli) ? crypto.randomUUID() : null;
      const model = str(p.model, 80).trim();
      const effort = str(p.effort, 20).trim().toLowerCase();
      if (model && !/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,79}$/.test(model)) throw new Error('That model name has characters a command line cannot take.');
      if (effort && !/^[a-z]{2,12}$/.test(effort)) throw new Error('That effort level is not a plain word.');
      const asked = str(p.permission, 10).trim();
      if (asked && !PERMISSIONS.includes(asked as SpacePermission)) throw new Error(`permission is one of: ${PERMISSIONS.join(', ')}.`);
      const permission = kind === 'agent' && asked ? spacePermissionFor(cli, asked as SpacePermission) : 'ask';
      const allowed = spacePermissionLaunch(cli, permission);
      const launchArgs: string[] = [
        ...(allowed?.args ?? []),
        ...(nativeId ? ['--session-id', nativeId] : []),
        ...(kind === 'agent' && model ? (cli === 'codex' || cli === 'gemini' ? ['-m', model] : ['--model', model]) : []),
        ...(kind === 'agent' && effort ? (cli === 'claude' ? ['--effort', effort] : cli === 'codex' ? ['-c', `model_reasoning_effort=${effort}`] : []) : []),
      ];
      const session = kind === 'terminal'
        ? await createTerminalSession({ cwd, ...(name ? { name } : {}), ...(shell ? { shell: shell.path, shellArgs: shell.kind === 'wsl' && shell.distro ? ['-d', shell.distro] : undefined } : {}) }, true)
        : await createAgentSession({ cli, cwd, ...(name ? { name } : {}), ...(launchArgs.length ? { launchArgs } : {}), ...(allowed && Object.keys(allowed.env).length ? { env: allowed.env } : {}) }, true);
      if (permission !== 'ask') {
        const patch = permissionFields(permission);
        Object.assign(session, patch);
        useTerminalStore.setState((s) => ({ sessions: s.sessions.map((x) => (x.id === session.id ? { ...x, ...patch } : x)) }));
      }
      madeHeadless.add(session.id);
      keepOffscreenScreen(session.id, HEADLESS_COLS, HEADLESS_ROWS, kind === 'terminal' ? TERMINAL_SCROLLBACK : undefined);
      if (nativeId) namedConversations.set(session.id, { cli, nativeId });
      if (shown) showInGrid(session.id);
      const prompt = str(p.prompt);
      const starting = startNewSession(session.id, shown);
      const early = await Promise.race([
        starting.then(() => 'started' as const, (error: unknown) => ({ error })),
        sleep(CREATE_WAIT_MS).then(() => 'starting' as const),
      ]);
      if (typeof early === 'object') {
        await closeQuietly(session.id);
        throw new Error(`The ${kind === 'terminal' ? 'terminal' : 'agent'} did not start: ${reason(early.error)}`);
      }
      void starting.then(() => (prompt.trim() ? deliverFirstPrompt(session.id, prompt) : undefined), async (error) => {
        console.warn('[remote] the new agent did not start:', error);
        await closeQuietly(session.id);
      });
      return { sessionId: session.id };
    },

    'session.close': async (p) => {
      const session = sessionNamed(p.sessionId);
      await useTerminalStore.getState().closeSessionAndWait(session.id);
      return { ok: true };
    },

    'sessions.watch': (_p, conn) => {
      watchSessions(conn, helpers.push);
      return { ok: true };
    },

    'sessions.unwatch': (_p, conn) => {
      sessionWatchers.delete(conn);
      stopWatching();
      return { ok: true };
    },
  };
}
