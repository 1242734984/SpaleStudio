import { SwarmConversationRecovery } from './SwarmConversationRecovery';
import { swarmTerminalReconnectArchive, validSwarmTerminalOperator, swarmTerminalDraft, registerSwarmTerminalInput, submitSwarmTerminalInput, type SwarmTerminalOperatorContext } from '../../lib/swarm/terminal-operator';
import { prepareTerminalDisposal } from '../../lib/terminal-dispose';
import { claimSpaceTerminal, publishSpaceTerminal, releaseSpaceTerminal } from '../../stores/space-launch-store';
import { launchFailure } from '../../lib/swarm/launch-screen';
import { useFloatingStore } from '../../stores/floating-store';
import { technicalDetails } from '../../lib/diagnostic-details';
import { terminalFault } from '../../lib/terminal-diagnostics';
import { terminalStartupSettled } from '../../lib/terminal-startup';
import { startTerminalOrRecover, recoverEndedAgent } from '../../lib/terminal-runtime';
import { awaitTerminalExecutionIntent, cancelTerminalExecutionIntent } from '../../lib/resource-client';
import { studioTerminalDraft, subscribeStudioTerminalDraft, editStudioTerminalDraft, draftDisplay, sendAgentGuiInput, sendStudioTerminalInput, terminalComposerHasDraft, terminalComposerText, terminalComposerAt, type AgentGuiInputPorts } from '../../lib/agent-session-input';
import { loadRecall, recallDown, recallUp, recalledText } from '../../lib/terminal-recall';
import { watchBusy } from '../../lib/agent-bus-hold';
import { unwatchAgentScreen, useAgentScreenStore, watchAgentScreen } from '../../lib/agent-screen';
import { keepTileMode, startTileModeMemory } from '../../lib/agent-mode-memory';
import { getAgentCli, idlePatternFor } from '../../../shared/agent-clis';
import { useNotificationStore } from '../../stores/notification-store';
import { useResourceStore } from '../../stores/resource-store';
import { reportDiagnostic } from '../../stores/diagnostic-report-store';
import { activateWarmTerminal, checkpointTerminal, discoverTerminalArchive, registerTerminalAncestors, retainedTerminalAncestors, registerTerminalArchive, retainedTerminalArchive, restoreTerminalHistory, restoreLegacyTerminalBuffer, writeParsed } from '../../lib/terminal-history';
import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { ArrowDown, Check } from 'lucide-react';
import { AgentViewSwitch } from './AgentViewSwitch';
import { Terminal } from '@xterm/xterm';
import { acquireTerminalScreen, recordTerminalScreen } from '../../lib/swarm/agent-focus';
import { emitTerminalInput } from '../../lib/swarm/terminal-feed';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { terminalSearchOptions } from './terminal-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { createTerminalLinkHandler } from '../../lib/browser/terminal-links';
import { openWorkspaceBrowser } from '../../lib/browser/workspace-browser';
import { SerializeAddon } from '@xterm/addon-serialize';
import { attachTerminalWebgl, type TerminalWebgl } from '../../lib/terminal-webgl';
import { TerminalHeader } from './TerminalHeader';
import { awaitingPermissionMenu } from '../../lib/agent-gate';
import { parseNativeChoiceScreen, isNativeChoiceInput } from '../../lib/native-choice';

import { permissionScreen, providerForSession, swarmAgentForSession } from '../../lib/permission-context';
import { promptForTail } from '../../../shared/agent-prompt';
import { ContextMenu, ContextMenuItem } from '../common/ContextMenu';
import { useTerminalStore, terminalInstances, terminalSerializeAddons, pendingScrollback, pendingAdoptionRepaint } from '../../stores/terminal-store';
import { terminalViewportInteraction, guardTerminalViewport, trackTerminalStartup, onTerminalStartupPresented, recentOutput, terminalStartupPresented, markTerminalStartupPresented, preserveTerminalViewport, rememberTerminalViewport, retainedTerminalViewport, restoreTerminalViewport, releaseTerminalView, terminalWasAttached, terminalReplayRequired, terminalArchiveId, appliedTerminalPosition, beginTerminalIO, attachTerminalSink } from '../../lib/terminal-io';
import { useDockStore, terminalMaximized, toggleTerminalFullscreen, type TerminalDropZone } from '../../stores/dock-store';
import { registerTileSender } from '../../lib/tile-senders';
import { addToChatTabs, allToTerminals, hasChatTabs, showAllAsChatTabs } from '../../lib/chat-deck';
import { transferContext, transferSummary, pasteIntoTarget } from '../../lib/terminal-context-transfer';
import { hasConversationDrag, takeConversationDrag, SummaryDropRequest } from '../../lib/swarm-chat-summary';
import { registerTerminalTransfer } from '../../lib/automation-terminal-transfer-controller';
import {registerTerminalInsertOwner,retainHeldTerminalInput,retainedInsertText,terminalInsertHeld} from '../../lib/automation-terminal-insert-owner';
import { dragHasPaths, countDraggedFiles, readDroppedPathsAsync, formatPathsForTerminal } from '../../lib/dropped-paths';
import { renameSession, cdSession, restartSessionIn, switchSessionCli } from '../../lib/session-actions';
import { modelLaunchArgs } from '../../lib/agent-launch-options';
import { noteShortcutStart } from '../../lib/agent-shortcuts';
import type { AgentChoice } from './agent-menu';
import { setAgentMode, supportsAgentMode, tileAutoOn } from '../../lib/agent-mode';
import { useSettingsStore } from '../../stores/settings-store';
import { useCliCapsStore } from '../../stores/cli-caps-store';
import { useThemeStore } from '../../stores/theme-store';
import { useHistoryStore } from '../../stores/history-store';
import { useToastStore } from '../../stores/toast-store';
import { resolveMentionLine, eraseKeys, type MentionTarget } from '../../lib/agent-mention';
import { terminalPresentation } from './terminal-palette';
import type { ClipboardSnapshot, TerminalSession } from '../../../shared/types';
import { pickFolder } from '../common/FolderPicker';
import { TileMemoryNote } from '../swarm/MemoryNoteCard';
import { jiggleColumns, ptyGeometry } from '../../lib/witness-probe';
import { resizePty } from '../../lib/pty-resize';
import { followTerminalTail, showTerminalTail, tailMouseReport, terminalAtTail } from '../../lib/terminal-tail';
import { PTY_HOST } from '../../lib/pty-host';
import { writeTerminal } from '../../lib/terminal-input';
import { isRightButtonReport } from '../../lib/terminal-mouse';
import { tileConversation, tileTurnRunning, watchTileConversations } from '../../lib/tile-conversation';
import { reportedMessages } from '../../lib/tile-reports';
import type { HistoryMessage } from './tile-chat-items';
import { agentWithModel, markTileHandoffSent, readTileConversation, saveTileHandoffFile, startTileHandoff, tileHandoff, tileHandoffBlock, tileHandoffWire, tileTranscript } from './tile-handoff';
import { terminalRemote } from '../../stores/terminal-remote-store';
import { useSshLaunchStore } from '../../lib/ssh-launch';
import { startSshConversations } from '../../lib/ssh-conversation';
import { askedIn, TerminalBrowserAsk } from './TileAsk';
import { useTurnWaiting } from './use-turn-waiting';
import { pasteOverSsh } from '../../lib/ssh-upload';
import { cursorPlace, typedLineVerdict, type LineStart } from '../../lib/typed-secret';

const REMOTE_RESIZE_SETTLE_MS = 350;

const TileChat = React.lazy(() => import('./TileChat').then(module => ({ default: module.TileChat })));

let webglPaintsNothing = false;

function firstTextRow(term: Terminal): number {
  const buffer = term.buffer.active;
  for (let row = 0; row < term.rows; row++) {
    if (buffer.getLine(buffer.viewportY + row)?.translateToString(true).trim()) return row;
  }
  return -1;
}

function webglRowPainted(term: Terminal, row: number): boolean | undefined {
  const screen = term.element?.querySelector('.xterm-screen');
  const canvas = screen ? Array.from(screen.querySelectorAll(':scope > canvas')).find(c => !c.className.includes('-layer')) as HTMLCanvasElement | undefined : undefined;
  if (!canvas || canvas.width === 0 || canvas.height === 0 || term.rows === 0) return undefined;
  const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
  if (!gl || gl.isContextLost()) return undefined;
  const h = Math.max(1, Math.floor(canvas.height / term.rows));
  const y = Math.max(0, canvas.height - (row + 1) * h);
  const pixels = new Uint8Array(canvas.width * h * 4);
  try { gl.readPixels(0, y, canvas.width, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels); } catch { return undefined; }
  if (gl.getError() !== gl.NO_ERROR) return undefined;
  for (let i = 4; i < pixels.length; i += 4) {
    if (pixels[i] !== pixels[0] || pixels[i + 1] !== pixels[1] || pixels[i + 2] !== pixels[2] || pixels[i + 3] !== pixels[3]) return true;
  }
  return false;
}

function awaitingNativeChoice(sessionId: string, screen?: string, cli?: string): boolean {
  return awaitingPermissionMenu(sessionId, screen, cli) || !!parseNativeChoiceScreen(screen);
}



function terminalPaneFontSize(base: number, width: number): number {
  if (width <= 0) return base;
  return width < 340 ? Math.max(10, base - 2)
    : width < 460 ? Math.max(10, base - 1) : base;
}

/**
 * The size each session's terminal was last fitted to its own box, which is the size its process has. A view
 * built again for the session (a tile moved, or taken into the chat tabs and back) starts at it instead of a
 * terminal's stock 80 by 24, so what it shows is laid out once.
 */
const fittedSizes = new Map<string, { cols: number; rows: number }>();
/**
 * Whose terminal this is, and whether it keeps the size it has: one standing behind its agent's chat among the
 * chat tabs does. Nobody sees it there, and fitting it to the tabs would resize its process on the way in and
 * again on the way back to its tile, so the agent would draw its whole screen twice for nothing and the tiles
 * would jump as they return.
 */
const geometries = new WeakMap<Terminal, { session: string; held: () => boolean }>();

function fitTerminalViewport(term: Terminal, addon: FitAddon | null, container: HTMLElement | null): void {
  const geometry = geometries.get(term);
  if (geometry?.held()) return;
  const rect = container?.getBoundingClientRect();
  if (!addon || !rect || rect.width <= 0 || rect.height <= 0) return;
  const proposed = addon.proposeDimensions();
  if (!proposed || !Number.isFinite(proposed.cols) || !Number.isFinite(proposed.rows)
    || proposed.cols < 2 || proposed.rows < 1) return;
  const size = ptyGeometry(proposed.cols, proposed.rows);
  if (geometry) fittedSizes.set(geometry.session, size);
  if (size.cols === term.cols && size.rows === term.rows) return;
  preserveTerminalViewport(term, () => {
    if (size.cols === proposed.cols && size.rows === proposed.rows) addon.fit();
    else term.resize(size.cols, size.rows);
  }, true);
}

type GridZone = Exclude<TerminalDropZone, 'center'>;
type DropAction =
  | { kind: 'grid'; zone: GridZone; span: boolean }
  | { kind: 'swap' }
  | { kind: 'context' }
  | { kind: 'summary' };

const SWAP_BAND_PX = 40;
const SWAP_DWELL_MS = 240;

function computeTerminalDropAction(e: React.DragEvent): DropAction {
  const r = e.currentTarget.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return { kind: 'context' };
  if (e.clientY - r.top <= SWAP_BAND_PX) return { kind: 'swap' };
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  const EDGE = 0.28;
  const dist = { left: x, right: 1 - x, top: y, bottom: 1 - y };
  const min = Math.min(dist.left, dist.right, dist.top, dist.bottom);

  if (min <= EDGE) {
    let zone: GridZone = 'bottom';
    if (min === dist.left) zone = 'left';
    else if (min === dist.right) zone = 'right';
    else if (min === dist.top) zone = 'top';

    let span = false;
    const dock = (e.currentTarget as HTMLElement).closest('.flexlayout__layout') as HTMLElement | null;
    if (dock) {
      const d = dock.getBoundingClientRect();
      const OUTER = 0.12;
      if (zone === 'left') span = (e.clientX - d.left) / d.width < OUTER;
      else if (zone === 'right') span = (d.right - e.clientX) / d.width < OUTER;
      else if (zone === 'top') span = (e.clientY - d.top) / d.height < OUTER;
      else span = (d.bottom - e.clientY) / d.height < OUTER;
    }
    return { kind: 'grid', zone, span };
  }

  return y < 0.5 ? { kind: 'context' } : { kind: 'summary' };
}

interface TerminalPanelProps {
  session: TerminalSession;
  onRequestNewTerminal: () => void;
  onDetach?: () => void;
  isFloating?: boolean;
  alwaysOnTop?: boolean;
  onTogglePin?: () => void;
  onDockBack?: () => void;
  onFloatingClose?: () => void;
  onFloatingMinimize?: () => void;
  onFloatingMaximize?: () => void;
  onPermissionRestart?: (session: TerminalSession) => void;
  embedded?: boolean;
  deck?: boolean;
  visible?: boolean;
  followOutputOnShow?: boolean;
  onHistoryState?: (state: 'loading' | 'ready' | 'failed') => void;
  swarmOperator?: SwarmTerminalOperatorContext;
}

function shouldStealFocus(container: HTMLElement | null): boolean {
  if (typeof document === 'undefined') return true;
  if (container && (container.closest('[inert]') || getComputedStyle(container).visibility !== 'visible' || !container.getClientRects().length)) return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active || active === document.body) return true;
  if (container && container.contains(active)) return true;

  const tag = active.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable) return false;

  const modal = active.closest('[aria-modal="true"], [role="dialog"]');
  if (modal && (!container || !modal.contains(container))) return false;

  return true;
}

/** The clipboard as it is at the moment of a paste. The bridge's own copy is refreshed only when Ctrl goes down,
 *  which a person's Ctrl+V gives time for and a program's does not: a dictation app puts its words on the clipboard
 *  and sends Ctrl and V together, so that copy still held the clipboard from before, and the path of an old picture
 *  or file was pasted instead of the words. The bridge's copy is used only when the clipboard cannot be read now. */
function clipboardNow(): Promise<ClipboardSnapshot> {
  return Promise.resolve(window.spalestudio.clipboardSnapshot?.())
    .catch(() => null)
    .then((clip) => clip ?? {
      text: window.spalestudio.clipboardReadText(),
      hasImage: false,
      imagePath: window.spalestudio.clipboardReadImage(),
      files: window.spalestudio.clipboardReadFiles?.() ?? [],
    });
}

const TerminalPanelContent: React.FC<TerminalPanelProps> = ({
  session,
  onRequestNewTerminal,
  onDetach,
  isFloating,
  alwaysOnTop,
  onTogglePin,
  onDockBack,
  onFloatingClose,
  onFloatingMinimize,
  onFloatingMaximize,
  onPermissionRestart,
  embedded,
  deck = false,
  visible: panelVisible = true,
  followOutputOnShow = false,
  onHistoryState,
  swarmOperator,
}) => {
  const deckRef = useRef(deck);
  deckRef.current = deck;
  const liveSession = useTerminalStore((s) => s.sessions.find((ss) => ss.id === session.id)) || session;
  const resizeLivePty = useCallback((cols: number, rows: number, keep = false) => {
    const current = useTerminalStore.getState().sessions.find(s => s.id === session.id) ?? session;
    if (current.isActive) {
      resizePty(session.id, cols, rows, keep);
    }
  }, [session.id]);
  const operatorContext = swarmOperator && validSwarmTerminalOperator(swarmOperator) ? swarmOperator : undefined;
  const operatorContextRef = useRef(operatorContext); operatorContextRef.current = operatorContext;
  const hasAgentInput = (current: TerminalSession) => !current.isActive
    || (current.runtimeState !== 'shell' && (current.runtimeState === 'agent' || current.type === 'agent' || !!current.cliId));
  const operatorEnabled = hasAgentInput(liveSession) && (!!operatorContext || !!swarmAgentForSession(session.id)?.agent);
  const remoteCli = useSshLaunchStore(s => s.cliBySession[session.id]);
  const chatAvailable = liveSession.type === 'agent' || !!liveSession.cliId || !!remoteCli;
  useEffect(() => { watchTileConversations(); }, []);
  const guiMode = chatAvailable && liveSession.guiMode === true;
  const chatTabsOpen = useTerminalStore(s => s.sessions.some(other => !other.background && other.chatDeck !== undefined));
  const [guiMounted, setGuiMounted] = useState(guiMode);
  useEffect(() => { if (guiMode) setGuiMounted(true); }, [guiMode]);
  const [guiLeaving, setGuiLeaving] = useState(false);
  // An earlier message brought back with the arrows, drawn over the agent's input line until it is taken or left.
  const [recallView, setRecallView] = useState<{ text: string; top: number; left: number; width: number; rowHeight: number; rows: number; gutter: number;
    background: string; foreground: string } | null>(null);
  const wasGui = useRef(guiMode);
  useEffect(() => {
    const leaving = wasGui.current && !guiMode;
    wasGui.current = guiMode;
    setGuiLeaving(leaving);
    if (!leaving) return undefined;
    const timer = setTimeout(() => setGuiLeaving(false), 200);
    return () => clearTimeout(timer);
  }, [guiMode]);
  const guiShown = guiMode || guiLeaving;
  const guiPorts = useRef<AgentGuiInputPorts | null>(null);
  const waitsInTerminal = useTurnWaiting(liveSession, guiMode);
  const asking = useNotificationStore(s => guiMode && !!askedIn(s, session.id)) || waitsInTerminal;
  const visible = panelVisible && !guiMode;
  const parkedInTabs = useRef(false);
  parkedInTabs.current = deck && guiMode;
  const presented = useRef(visible); presented.current = visible;
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const previousVisibility = useRef(visible);
  const showLatestRequested = useRef(followOutputOnShow && visible && !retainedTerminalViewport(session.id));
  const viewportReady = useRef(false);
  const followReading = useRef(false);
  if (followOutputOnShow && visible && !previousVisibility.current) showLatestRequested.current = true;
  const [retention, setRetention] = useState<'hot' | 'warm' | 'cold'>('hot');
  const initialHistoryNotice = useRef({ id: session.id, show: !terminalWasAttached(session.id) });
  if (initialHistoryNotice.current.id !== session.id) {
    initialHistoryNotice.current = { id: session.id, show: !terminalWasAttached(session.id) };
  }
  const [historyBusy, setHistoryBusy] = useState(() => !!(session.archiveId || session.historyArchiveIds?.length || pendingScrollback.has(session.id)));
  const [historyFailed, setHistoryFailed] = useState(false);
  const historyStateCallback = useRef(onHistoryState); historyStateCallback.current = onHistoryState;
  const [startupBusy, setStartupBusy] = useState(() => liveSession.isActive && liveSession.type === 'agent' && !terminalStartupPresented(session.id));
  const [spaceViewReady, setSpaceViewReady] = useState(false);
  const [spaceNativeStarted, setSpaceNativeStarted] = useState(false);
  const [spaceStartFailed, setSpaceStartFailed] = useState(false);
  const spaceViewOwner = useRef({});
  useEffect(() => {
    historyStateCallback.current?.(historyFailed ? 'failed' : historyBusy || !spaceViewReady ? 'loading' : 'ready');
  }, [session.id, historyBusy, historyFailed, spaceViewReady]);
  useEffect(() => { const owner = spaceViewOwner.current; claimSpaceTerminal(session.id, owner); return () => releaseSpaceTerminal(session.id, owner); }, [session.id]);
  useEffect(() => {
    const phase = liveSession.launchState === 'queued' ? 'queued' : spaceStartFailed ? 'failed' : historyBusy ? 'history' : startupBusy
      ? liveSession.restoringConversation ? 'conversation' : 'starting'
      : spaceViewReady && (spaceNativeStarted || !liveSession.isActive) ? 'ready' : 'starting';
    publishSpaceTerminal(session.id, spaceViewOwner.current, phase);
  }, [session.id, historyBusy, startupBusy, spaceViewReady, spaceNativeStarted, spaceStartFailed, liveSession.isActive, liveSession.restoringConversation, liveSession.launchState]);
  const [savedHistoryAvailable, setSavedHistoryAvailable] = useState(() => !!retainedTerminalArchive(session.id));
  const requestedHistoryAbort = useRef<AbortController | null>(null);
  const historyOperation = useRef(false);
  const replayingInput = useRef(false);
  const historyFailureAt = useRef(0);
  const lastVisibleAt = useRef(Date.now());
  const historyAbort = useRef(new AbortController());
  const graphics = useRef<{ release: () => void; restore: () => void } | null>(null);
  const resourceSnapshot = useResourceStore(s => s.snapshot);
  const cold = retention === 'cold';
  useEffect(() => {
    historyAbort.current = new AbortController();
    return () => historyAbort.current.abort();
  }, [session.id]);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchAwaitingFirstMatch = useRef(false);
  const [searchFound, setSearchFound] = useState<boolean | null>(null);
  const [searchResults, setSearchResults] = useState({ resultIndex: -1, resultCount: 0 });
  const [debugSnapshot, setDebugSnapshot] = useState<unknown>(null);
  const readDebug = async () => {
    if (import.meta.env.DEV) {
      try { setDebugSnapshot(await window.spalestudio.terminalDebug({ enabled: true })); }
      catch { setDebugSnapshot({ available: false }); }
    }
  };
  const closeSearch = useCallback(() => {
    setShowSearch(false); setSearchQuery(''); setSearchFound(null);
    searchAwaitingFirstMatch.current = false;
    searchAddonRef.current?.clearDecorations();
    termRef.current?.focus();
  }, []);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);

  const { activeId, setActive, removeSession, fullscreenId, minimizeSession, toggleAutoAccept, setDraggingId } = useTerminalStore();
  const draggingId = useTerminalStore((s) => s.draggingId);
  const [isDropTarget, setIsDropTarget] = useState(false);
  const [dropAction, setDropAction] = useState<DropAction | null>(null);
  const swapTimer = useRef<number | null>(null);
  useEffect(() => () => { if (swapTimer.current !== null) window.clearTimeout(swapTimer.current); }, []);
  const [fileDrop, setFileDrop] = useState<number | null>(null);
  const [transferStatus, setTransferStatus] = useState<string | null>(null);
  const [insertHeld, setInsertHeld] = useState(false);
  const [conversationDrop, setConversationDrop] = useState(false);
  const [summaryPending, setSummaryPending] = useState(false);
  const summaryRequest = useRef(new SummaryDropRequest());
  const summaryScope = useRef({ alive: true, revision: 0 });
  const summaryRun = useRef(0);
  const summaryStoreOwned = useRef(false);
  if (useTerminalStore.getState().sessions.some(s => s.id === session.id)) summaryStoreOwned.current = true;
  const currentSummarySession = useRef(liveSession); currentSummarySession.current = liveSession;
  const shellSummaryDraft = useRef({ text: '', identity: '' });
  const summaryTargetIdentity = useCallback((): string | null => {
    const scope = summaryScope.current;
    const stored = useTerminalStore.getState().sessions.find(s => s.id === currentSummarySession.current.id);
    if (summaryStoreOwned.current && !stored) return null;
    const current = stored ?? currentSummarySession.current;
    if (!scope.alive || !presented.current || !current.isActive || !viewportReady.current
      || historyOperation.current || replayingInput.current || !termRef.current) return null;
    return JSON.stringify([current.id, current.pid, current.createdAt, current.type,
      current.cliId, current.cwd, current.archiveId, terminalArchiveId(current.id) ?? retainedTerminalArchive(current.id)]);
  }, []);
  useEffect(() => {
    summaryScope.current.alive = true;
    setSummaryPending(false); setConversationDrop(false); setTransferStatus(null);
    return () => {
      summaryScope.current.alive = false;
      summaryScope.current.revision++;
      summaryRequest.current.cancel();
    };
  }, [session.id, visible, cold, liveSession.isActive, liveSession.pid, liveSession.createdAt,
    liveSession.archiveId, liveSession.type, liveSession.cliId, liveSession.cwd]);

  const { settings } = useSettingsStore();
  const lowCpu = resourceSnapshot?.managed === true && settings.performance?.lowCpu === true;
  const { resolved: theme } = useThemeStore();
  const historyAddEntry = useHistoryStore((s) => s.addEntry);
  const cmdBufferRef = useRef<string>('');
  /** Where the cursor stood when the line in `cmdBufferRef` was begun (`lib/typed-secret.ts`). */
  const lineStartRef = useRef<LineStart | null>(null);
  const operatorDraftRef = useRef<ReturnType<typeof studioTerminalDraft>>();
  if (!operatorDraftRef.current) operatorDraftRef.current = { text: '', cursor: 0, status: '', sending: false };
  const operatorDraft = operatorContext ? swarmTerminalDraft(operatorContext) : liveSession.isActive
    ? studioTerminalDraft(session.id) : operatorDraftRef.current;
  const reconnectArchive = operatorContext && !liveSession.isActive ? swarmTerminalReconnectArchive(operatorContext) : undefined;
  const insertOperatorDraft = useRef<((text: string) => boolean) | null>(null);
  const contextMenuInputTrusted = useRef(false);
  const [, refreshOperatorDraft] = useState(0);
  const renderOperatorDraft = () => refreshOperatorDraft(n => n + 1);
  useEffect(() => subscribeStudioTerminalDraft(operatorDraft, () => refreshOperatorDraft(n => n + 1)), [operatorDraft]);
  useEffect(()=>registerTerminalInsertOwner(session.id,{
    ended:()=>{setInsertHeld(false);void (window.spalestudio as any).terminalInsertOwnerEnded?.(session.id);},
    held:(active:boolean)=>setInsertHeld(active),
    ready:()=>!!summaryTargetIdentity()&&!operatorDraft.sending&&!operatorDraft.text&&!shellSummaryDraft.current.text&&!summaryRequest.current.busy,
    retain:data=>{
      const draft=shellSummaryDraft.current;
      try{draft.text=retainedInsertText(draft.text,data);draft.identity=summaryTargetIdentity()??draft.identity;renderOperatorDraft();setTransferStatus('Input kept in the local draft while the reviewed paste finishes. Review it before sending.');}
      catch(error){setTransferStatus(error instanceof Error?error.message:'Input is held.');}
    },
  }),[session.id,operatorDraft,summaryTargetIdentity]);

  const insertSummaryDraft = useCallback((text: string): boolean => {
    const current = currentSummarySession.current;
    if (!summaryTargetIdentity()) return false;
    if (swarmAgentForSession(current.id)?.agent) {
      if (operatorDraft.sending) return false;
      const archive = terminalArchiveId(current.id) ?? retainedTerminalArchive(current.id) ?? current.archiveId;
      if (operatorDraft.archiveId && operatorDraft.archiveId !== archive) return false;
      const before = operatorDraft.text.slice(0, operatorDraft.cursor);
      const after = operatorDraft.text.slice(operatorDraft.cursor);
      const insertion = (before && !before.endsWith('\n') ? '\n' : '') + text + (after && !after.startsWith('\n') ? '\n' : '');
      if (new TextEncoder().encode(before + insertion + after).length > 15 * 1024) return false;
      return insertOperatorDraft.current?.(insertion) === true;
    }
    const draft = shellSummaryDraft.current, identity = summaryTargetIdentity();
    if (!identity || (draft.text && draft.identity !== identity)) return false;
    const next = draft.text ? draft.text + '\n\n' + text : text;
    if (new TextEncoder().encode(next).length > 15 * 1024) return false;
    draft.text = next; draft.identity = identity; renderOperatorDraft();
    return true;
  }, [operatorDraft, summaryTargetIdentity]);
  useEffect(() => registerTerminalTransfer(session.id, {
    read: () => {
      const identity = summaryTargetIdentity(), current = currentSummarySession.current;
      const archive = terminalArchiveId(current.id) ?? retainedTerminalArchive(current.id) ?? current.archiveId;
      if (!identity || !archive || !current.cwd) return null;
      const operator = !!swarmAgentForSession(current.id)?.agent;
      if (operator && operatorDraft.archiveId && operatorDraft.archiveId !== archive) return null;
      if (!operator && shellSummaryDraft.current.text && shellSummaryDraft.current.identity !== identity) return null;
      return { identity: JSON.stringify([identity, summaryScope.current.revision]), archiveId: archive, cwd: current.cwd,
        kind: operator ? 'operator' : 'summary', text: operator ? operatorDraft.text : shellSummaryDraft.current.text,
        cursor: operator ? operatorDraft.cursor : shellSummaryDraft.current.text.length,
        busy: summaryRequest.current.busy || (operator && operatorDraft.sending) };
    },
    insert: insertSummaryDraft,
  }), [session.id, operatorDraft, summaryTargetIdentity, insertSummaryDraft]);


  const mentionTargetsRef = useRef<MentionTarget[]>([]);
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void window.spalestudio.agentBusList?.()
        .then((list) => { if (alive) mentionTargetsRef.current = list ?? []; })
        .catch(() => { });
    };
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  const writeToTerminal = useCallback(
    (data: string) => {
      if(retainHeldTerminalInput(session.id,data))return;
      emitTerminalInput(session.id, data);
      writeTerminal(session.id, data);
      termRef.current?.focus();
    },
    [session.id],
  );

  const isFocused = panelVisible && (isFloating || activeId === session.id);
  const coversBox = fullscreenId === session.id;
  const dockMaximized = useDockStore(s => terminalMaximized(s.model, session.id));
  const isFullscreen = coversBox || dockMaximized;

  const presentation = terminalPresentation(theme, settings.terminal.terminalTheme, liveSession.cliId);
  const getTerminalTheme = useCallback(() => {
    return terminalPresentation(theme, settings.terminal.terminalTheme, liveSession.cliId).palette;
  }, [theme, settings.terminal.terminalTheme, liveSession.cliId]);

  useEffect(() => {
    if (!containerRef.current || cold) return;
    viewportReady.current = false;

    const effectiveFontSize = terminalPaneFontSize(settings.terminal.fontSize, containerRef.current.clientWidth);
    const knownSize = liveSession.isActive ? fittedSizes.get(session.id) : undefined;
    const term = new Terminal({
      ...(knownSize ? { cols: knownSize.cols, rows: knownSize.rows } : {}),
      fontFamily: settings.terminal.fontFamily,
      fontSize: effectiveFontSize,
      lineHeight: settings.terminal.lineHeight,
      customGlyphs: true,
      cursorStyle: settings.terminal.cursorStyle,
      cursorBlink: lowCpu ? false : settings.terminal.cursorBlink,
      scrollback: settings.terminal.scrollback,
      scrollOnUserInput: false,
      windowsPty: PTY_HOST,
      disableStdin: !liveSession.isActive && !operatorContext,
      theme: getTerminalTheme(),
      minimumContrastRatio: 4.5,
      allowProposedApi: true,
    });

    geometries.set(term, { session: session.id, held: () => parkedInTabs.current && fittedSizes.has(session.id) });
    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    const activateWebLink = createTerminalLinkHandler({
      hasSelection: () => term.hasSelection(),
      open: (url) => {
        if (isFloating) {
          void window.spalestudio.floatOpenTerminalLink(url).catch(() => {
            useToastStore.getState().addToast('error', 'Could not open the link in the main window. Dock this terminal back and try again.');
          });
        } else if (!openWorkspaceBrowser(url)) {
          useToastStore.getState().addToast('error', 'Could not open the link in this workspace.');
        }
      },
    });
    term.options.linkHandler = { activate: activateWebLink, allowNonHttpProtocols: false };
    const webLinksAddon = new WebLinksAddon(activateWebLink);
    const serializeAddon = new SerializeAddon();

    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(webLinksAddon);
    term.loadAddon(serializeAddon);

    termRef.current = term;
    fitAddonRef.current = fitAddon;
    searchAddonRef.current = searchAddon;

    try { term.open(containerRef.current); } catch (error) {
      publishSpaceTerminal(session.id, spaceViewOwner.current, 'failed');
      terminalFault('init-failed');
      try { term.dispose(); } catch { }
      termRef.current = null; fitAddonRef.current = null; searchAddonRef.current = null;
      throw error;
    }
    guardTerminalViewport(term, containerRef.current);
    const releaseTail = followTerminalTail(term, containerRef.current);
    terminalInstances.set(session.id, term);
    startTileModeMemory();
    startSshConversations();
    watchAgentScreen(session.id, term, { replaying: () => replayingInput.current });
    terminalSerializeAddons.set(session.id, serializeAddon);
    const searchResultsListener = searchAddon.onDidChangeResults(result => {
      setSearchResults(result);
      const found = result.resultCount > 0 || term.hasSelection();
      setSearchFound(found);
      if (found && searchAwaitingFirstMatch.current) {
        searchAwaitingFirstMatch.current = false;
        const position = term.getSelectionPosition();
        if (position && document.activeElement === searchInputRef.current) {
          term.scrollToLine(Math.max(0, position.start.y - Math.floor(term.rows / 2)));
        }
      }
    });

    let webglAddon: TerminalWebgl | null = null;
    const restoreGraphics = () => {
    if (webglAddon || !presented.current || webglPaintsNothing) return;
    try {
      const addon: TerminalWebgl = attachTerminalWebgl(term, () => {
        if (webglAddon === addon) webglAddon = null;
        terminalFault('context-lost');
        try { term.refresh(0, term.rows - 1); } catch { }
      });
      webglAddon = addon;
      let emptyReads = 0;
      const verify = term.onRender(() => {
        if (webglAddon !== addon) { verify.dispose(); return; }
        const row = firstTextRow(term);
        if (row < 0) return;
        const painted = webglRowPainted(term, row);
        if (painted === undefined) return;
        if (painted) { verify.dispose(); return; }
        if (++emptyReads < 3) return;
        verify.dispose();
        webglPaintsNothing = true;
        webglAddon = null;
        terminalFault('paint-timeout');
        addon.dispose();
        try { term.refresh(0, term.rows - 1); } catch { }
      });
      term.refresh(0, term.rows - 1);
    } catch {
      terminalFault('renderer-error');
    }
    };
    restoreGraphics();
    const ownedGraphics = { release: () => { webglAddon?.dispose(); webglAddon = null; }, restore: restoreGraphics };
    graphics.current = ownedGraphics;

    registerTerminalAncestors(session.id, liveSession.historyArchiveIds ?? []);
    const hadPriorParser = terminalWasAttached(session.id);
    const wasAdopted = pendingAdoptionRepaint.has(session.id);
    const savedViewport = retainedTerminalViewport(session.id);
    const restoreInteraction = terminalViewportInteraction(term);
    const ioEpoch = beginTerminalIO(session.id);

    let cancelled = false;
    const startWaiter = new AbortController();
    const publishLaunchState = (launchState: TerminalSession['launchState']) => {
      if (cancelled) return;
      useTerminalStore.setState(state => {
        const live = state.sessions.find(item => item.id === session.id);
        if (!live || live.launchState === launchState) return state;
        return { sessions: state.sessions.map(item => item.id === session.id ? { ...item, launchState } : item) };
      });
    };
    if (liveSession.isActive && !wasAdopted && !terminalStartupPresented(session.id)) publishLaunchState('starting');
    let primed = false;
    setSpaceViewReady(false);
    setHistoryFailed(false);
    setSpaceNativeStarted(wasAdopted || !liveSession.isActive);
    setSpaceStartFailed(false);
    let startupPending = liveSession.isActive && liveSession.type === 'agent'
      && !wasAdopted && !terminalStartupPresented(session.id);
    setStartupBusy(startupPending);
    setHistoryBusy(!!(session.archiveId || liveSession.historyArchiveIds?.length || pendingScrollback.has(session.id)));
    const finishStartup = () => {
      if (cancelled || !startupPending) return;
      startupPending = false;
      if (launchFailure(recentOutput(session.id))) setSpaceStartFailed(true);
      markTerminalStartupPresented(session.id, ioEpoch);
      setStartupBusy(false);
    };
    const checkStartup = () => {
      if (!cancelled && startupPending && viewportReady.current && !replayingInput.current
        && (terminalStartupPresented(session.id) || terminalStartupSettled(recentOutput(session.id), liveSession.cliId))) finishStartup();
    };
    const startupParserListener = term.onWriteParsed(checkStartup);
    if (liveSession.isActive && liveSession.type === 'agent') trackTerminalStartup(session.id, liveSession.cliId);
    const removeStartupListener = onTerminalStartupPresented(session.id, () => {
      if (!cancelled && startupPending) term.write('', checkStartup);
    });
    if (wasAdopted) markTerminalStartupPresented(session.id, ioEpoch);

    const prime = () => {
      if (cancelled || primed) return;
      primed = true;

      const finish = (restored = false, onReady?: () => void) => {
      if (cancelled) return;
      const savedScrollback = restored ? undefined : pendingScrollback.get(session.id);
      if (savedScrollback) {
        setHistoryBusy(true);
        pendingScrollback.delete(session.id);
        void restoreLegacyTerminalBuffer(session.id, term, savedScrollback, value => { replayingInput.current = value; }, historyAbort.current.signal)
          .then(() => finish(true, onReady))
          .catch(error => {
            if (cancelled) return;
            pendingScrollback.set(session.id, savedScrollback);
            setHistoryFailed(true);
            reportDiagnostic('history-replay-failed', 'Could not display saved terminal history', 'The current terminal remains available. Its saved history has not been deleted.', session.id, technicalDetails(error,'history','replay-history'));
            finish(true, onReady);
          });
        return;
      }

      term.write('\x1b[?2004h');

      attachTerminalSink(session.id, term, ioEpoch);
      term.write('', () => {
        if (cancelled) return;
        viewportReady.current = true;
        setSpaceViewReady(true);
        setHistoryBusy(false);
        checkStartup();
        if (terminalViewportInteraction(term) !== restoreInteraction) {
          showLatestRequested.current = false;
        } else if (showLatestRequested.current && presented.current && !followReading.current) {
          showLatestRequested.current = false;
          showTerminalTail(term);
        } else if (savedViewport) restoreTerminalViewport(term, savedViewport, true);
        onReady?.();
      });
      };
      const needsArchive = terminalReplayRequired(session.id);
      const restore = () => {
      if (cancelled) return;
      if (retainedTerminalArchive(session.id) || retainedTerminalAncestors(session.id).length) {
        historyOperation.current = true; setHistoryBusy(true);
        void restoreTerminalHistory(session.id, term, settings.terminal.scrollback, value => { replayingInput.current = value; }, historyAbort.current.signal, true, { readOnly: !liveSession.isActive })
          .then(() => {
            if (cancelled) return;
            pendingScrollback.delete(session.id);
            try { fitTerminalViewport(term, fitAddon, containerRef.current); if (liveSession.isActive) resizeLivePty(term.cols, term.rows); } catch { }
            finish(true, () => { setHistoryBusy(false); setSavedHistoryAvailable(false); });
          }).catch(error => {
            if (cancelled) return;
            if (error?.name === 'AbortError') {
              finish(true, () => setHistoryBusy(false));
              return;
            }
            terminalFault('replay-failed');
            setHistoryFailed(true);
            finish(false, () => setHistoryBusy(false)); historyFailureAt.current = Date.now();
            reportDiagnostic('history-replay-failed', 'Could not display saved terminal history', 'The current terminal remains available. Its saved history has not been deleted.', session.id, technicalDetails(error,'history','replay-history'));
          }).finally(() => { if (!cancelled) historyOperation.current = false; });
      } else finish();
      };
      if (!retainedTerminalArchive(session.id) && (needsArchive || session.archiveId || !liveSession.isActive
        || (!pendingScrollback.has(session.id) && (hadPriorParser || wasAdopted)))) {
        setHistoryBusy(true);
        void discoverTerminalArchive(session.id, session.archiveId, historyAbort.current.signal).then(archiveId => {
          if (cancelled) return;
          if (archiveId) { registerTerminalArchive(session.id, archiveId); setSavedHistoryAvailable(true); }
          restore();
        }).catch(error => {
          if (cancelled) return;
          terminalFault('replay-failed');
          setHistoryFailed(true);
          useToastStore.getState().addToast('error', `Could not locate terminal history: ${String(error)}`);
          finish();
        });
      } else restore();
    };

    let fitAttempts = 0;
    let initialFitComplete = false;
    const maxFitAttempts = 10;
    let initialFitTimer: ReturnType<typeof setTimeout> | null = null;
    let initialFitRaf: number | null = null;

    const tryInitialFit = () => {
      if (cancelled || initialFitComplete) return;
      fitAttempts++;
      try {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) {
          fitFontToPane();
          fitTerminalViewport(term, fitAddon, containerRef.current);
          initialFitComplete = true;
          if (initialFitTimer) { clearTimeout(initialFitTimer); initialFitTimer = null; }
          const startingSession = useTerminalStore.getState().sessions.find(item => item.id === session.id);
          if (startingSession?.isActive && startingSession.createdAt === liveSession.createdAt) {
            const ownsPendingStart = () => {
              const current = useTerminalStore.getState().sessions.find(item => item.id === session.id);
              return !cancelled && !startWaiter.signal.aborted && terminalInstances.get(session.id) === term
                && current?.isActive && current.createdAt === startingSession.createdAt;
            };
            void startTerminalOrRecover(session.id, term.cols, term.rows, {
              signal: startWaiter.signal,
              getDimensions: () => {
                if (!ownsPendingStart()) return undefined;
                try {
                  const latestRect = containerRef.current?.getBoundingClientRect();
                  if (latestRect && latestRect.width > 0 && latestRect.height > 0) {
                    fitFontToPane();
                    fitTerminalViewport(term, fitAddon, containerRef.current);
                  }
                } catch { }
                return ownsPendingStart() ? { cols: term.cols, rows: term.rows } : undefined;
              },
              onQueued: () => { if (ownsPendingStart()) { setSpaceStartFailed(false);
                publishLaunchState(useResourceStore.getState().snapshot?.managed === true ? 'queued' : 'starting'); } },
            }).then(() => {
              if (!ownsPendingStart()) return;
              try {
                const latestRect = containerRef.current?.getBoundingClientRect();
                if (latestRect && latestRect.width > 0 && latestRect.height > 0) {
                  fitFontToPane();
                  fitTerminalViewport(term, fitAddon, containerRef.current);
                }
              } catch { }
              resizeLivePty(term.cols, term.rows);
              setSpaceNativeStarted(true); publishLaunchState(undefined);
            }).catch(error => {
              if (ownsPendingStart() && (error as Error)?.name !== 'AbortError') {
                publishLaunchState('failed');
                setSpaceStartFailed(true); finishStartup();
                reportDiagnostic('app-error', 'Could not start the terminal',
                  'The saved terminal history remains available.', session.id,
                  technicalDetails(error, 'terminal', 'startup'));
                term.write('\r\n[SpaleStudio] ' + String((error as Error)?.message ?? error) + '\r\n');
              }
            });
          }
          resizeLivePty(term.cols, term.rows);
          prime();
          try { term.refresh(0, term.rows - 1); } catch { }
          if (pendingAdoptionRepaint.delete(session.id)) {
            const pty = ptyGeometry(term.cols, term.rows);
            resizeLivePty(jiggleColumns(pty.cols), pty.rows, true);
            resizeLivePty(pty.cols, pty.rows);
          }
        } else if (fitAttempts < maxFitAttempts) {
          initialFitTimer = setTimeout(tryInitialFit, fitAttempts * 50);
        } else {
          prime();
        }
      } catch {
        if (fitAttempts < maxFitAttempts) {
          initialFitTimer = setTimeout(tryInitialFit, fitAttempts * 50);
        } else {
          prime();
        }
      }
    };

    initialFitRaf = requestAnimationFrame(() => {
      initialFitRaf = requestAnimationFrame(tryInitialFit);
    });

    let studioInput = false, composing = false;
    let inputEventTimer: ReturnType<typeof setTimeout> | undefined;
    let compositionTimer: ReturnType<typeof setTimeout> | undefined;
    const trustedInput = (event: Event) => {
      if (!event.isTrusted) return;
      studioInput = true;
      if (inputEventTimer) clearTimeout(inputEventTimer);
      inputEventTimer = setTimeout(() => { studioInput = false; }, 0);
    };
    const compositionStart = (event: Event) => { if (event.isTrusted) composing = true; };
    const compositionEnd = (event: Event) => { if (event.isTrusted) compositionTimer = setTimeout(() => { composing = false; }, 0); };
    const inputHost = containerRef.current!;
    for (const name of ['keydown', 'keypress', 'input', 'paste']) inputHost.addEventListener(name, trustedInput, true);
    inputHost.addEventListener('compositionstart', compositionStart, true);
    inputHost.addEventListener('compositionend', compositionEnd, true);
    const currentSession = () => useTerminalStore.getState().sessions.find(s => s.id === session.id) ?? session;
    const isStudioAgent = () => {
      if (!hasAgentInput(currentSession())) return false;
      const context = operatorContextRef.current;
      return context ? validSwarmTerminalOperator(context)
        : currentSession().isActive && !!swarmAgentForSession(session.id)?.agent;
    };
    const provider = () => providerForSession(session.id) ?? currentSession().cliId ?? useSshLaunchStore.getState().cliBySession[session.id];
    const promptMissing = () => {
      if (operatorContextRef.current || swarmAgentForSession(session.id)?.agent) return false;
      const screen = permissionScreen(session.id);
      return !screen || !idlePatternFor(provider()).test(screen);
    };
    const heldReason = () => {
      if (!currentSession().isActive) return undefined;
      const screen = permissionScreen(session.id);
      if (awaitingNativeChoice(session.id, screen ?? undefined, provider())) return 'Answer the current choice or permission before sending this message.';
      if (terminalComposerHasDraft(term)) return 'The CLI input already contains a draft. Send or clear it there before sending this message.';
      return undefined;
    };
    const stopBusyWatch = watchBusy(session.id, term, () => currentSession().isActive && provider() === 'claude');
    const operatorReadinessListener = term.onWriteParsed(() => {
      const status = operatorDraft.status ?? '';
      if ((status.startsWith('Held: The CLI input already contains a draft.')
        || status.startsWith('Held: Answer the current choice or permission')) && !heldReason()) {
        operatorDraft.status = '';
        if (!cancelled) renderOperatorDraft();
      }
    });
    const inputPorts: AgentGuiInputPorts = {
      current: currentSession,
      archiveId: () => terminalArchiveId(session.id) ?? retainedTerminalArchive(session.id) ?? currentSession().archiveId,
      provider,
      parserReady: () => !cancelled && viewportReady.current && !replayingInput.current && !historyOperation.current,
      parsed: () => writeParsed(term, ''),
      parsedSequence: () => appliedTerminalPosition(session.id)?.seq,
      screen: () => permissionScreen(session.id),
      awaitingPrompt: (screen, cli) => awaitingNativeChoice(session.id, screen, cli),
      heldReason,
      admit: async (intent, canContinue) => {
        return awaitTerminalExecutionIntent(session.id, intent, undefined, () => {
          operatorDraft.status = 'Queued until its slot is granted.';
          if (!cancelled) renderOperatorDraft();
        }, () => !cancelled && currentSession().isActive && (canContinue?.() ?? true));
      },
      release: intent => cancelTerminalExecutionIntent(session.id, intent),
      list: async () => { if (!window.spalestudio.terminalList) throw new Error('Native terminal identity is unavailable.'); return window.spalestudio.terminalList(); },
      hasChildren: pid => window.spalestudio.swarmProcessHasChildren?.(pid).catch(() => null) ?? Promise.resolve(null),
      write: async (...args) => {
        const generation = currentSession().runtimeProcessId;
        const [id, archive, text, request, sequence, prefix, lease] = args;
        if (!lease) throw new Error('The exact message execution lease is missing. Your draft was kept.');
        const result = await window.spalestudio.terminalExecutionGui(id, lease, archive, text, request, sequence, prefix);
        const live = currentSession();
        if (!cancelled && live.isActive && live.runtimeProcessId === generation
          && inputPorts.archiveId() === args[1]) emitTerminalInput(session.id, args[2] + '\r');
        return result;
      },
    };
    guiPorts.current = inputPorts;
    const unregisterOperator = operatorContextRef.current
      ? registerSwarmTerminalInput(operatorContextRef.current, session.id, inputPorts, () => { if (!cancelled) renderOperatorDraft(); })
      : () => {};
    const submitOperator = () => {
      const label = swarmAgentForSession(session.id)?.agent.label ?? currentSession().name;
      const context = operatorContextRef.current;
      const pending = context ? submitSwarmTerminalInput(context)
        : sendStudioTerminalInput(session.id, label, operatorDraft, inputPorts);
      renderOperatorDraft(); void pending.finally(() => { if (!cancelled) renderOperatorDraft(); });
    };
    const acceptStudioData = (data: string): boolean => {
      if (!isStudioAgent() || !(studioInput || composing)) return false;
      studioInput = false;
      if (data === '\r' && !operatorDraft.text && !operatorDraft.sending
        && currentSession().isActive && terminalComposerHasDraft(term)) return false;
      if (!operatorDraft.text && !operatorDraft.sending && promptMissing()) return false;
      const screen = permissionScreen(session.id);
      const permission = awaitingPermissionMenu(session.id, screen ?? undefined, provider());
      const selectorKey = data.length > 1 || /^[0-9\r\n\x1b]$/.test(data);
      if (currentSession().isActive && isNativeChoiceInput(data)
        && (permission || (selectorKey && !!parseNativeChoiceScreen(screen)))) return false;
      if (!operatorDraft.archiveId) operatorDraft.archiveId = inputPorts.archiveId();
      const action = editStudioTerminalDraft(operatorDraft, data);
      if (action === 'submit') submitOperator();
      else { if (operatorDraft.text && heldReason()) operatorDraft.status = 'Held: ' + heldReason(); renderOperatorDraft(); }
      return action !== 'raw';
    };
    const insertFromStudio = (text: string) => {
      if(retainHeldTerminalInput(session.id,text))return true;
      studioInput = true;
      const handled = acceptStudioData('\x1b[200~' + text + '\x1b[201~');
      studioInput = false;
      return handled;
    };
    insertOperatorDraft.current = insertFromStudio;
    // The first message typed into the terminal after a CLI switch carries the earlier conversation, as one sent
    // from the chat does: it is pasted after what was typed, then Enter goes after the same settle as a GUI send.
    const carryHandoff = (): boolean => {
      const handoff = tileHandoff(session.id);
      if (!handoff || handoff.sent) return false;
      // Only a message in the CLI's own input line, never an answer to one of its menus.
      if (awaitingNativeChoice(session.id, permissionScreen(session.id) ?? undefined, provider())) return false;
      const block = tileHandoffBlock(session.id, terminalComposerText(term));
      if (!block) return false;
      markTileHandoffSent(session.id);
      const started = currentSession().runtimeProcessId;
      const paste = '\x1b[200~' + block + '\x1b[201~' + (provider() === 'codex' ? '\x1b[C' : '');
      writeTerminal(session.id, paste);
      setTimeout(() => {
        const now = currentSession();
        if (cancelled || !now.isActive || now.runtimeProcessId !== started) return;
        emitTerminalInput(session.id, '\r');
        writeTerminal(session.id, '\r');
      }, new TextEncoder().encode(paste).length >= 1024 ? 2000 : 500);
      return true;
    };

    term.onData((sent) => {
      const data = tailMouseReport(term, sent);
      if (data === null) return;
      if (isRightButtonReport(data)) return;
      if (replayingInput.current) return;
      if(retainHeldTerminalInput(session.id,data))return;
      const userInput = studioInput || composing;
      if (acceptStudioData(data)) return;
      if (!currentSession().isActive) return;
      if (userInput && !terminalAtTail(term)) showTerminalTail(term);
      if (data === '\r') {
        const line = cmdBufferRef.current;
        const resolved = resolveMentionLine(line, mentionTargetsRef.current, session.id);
        if (resolved && (resolved.ok || resolved.reason !== 'unknown')) {
          writeTerminal(session.id, eraseKeys(line));
          cmdBufferRef.current = '';
          lineStartRef.current = null;

          if (resolved.ok) {
            void window.spalestudio.agentBusSend?.(resolved.target.id, resolved.text)
              .then((res) => {
                useToastStore.getState().addToast(
                  res?.ok ? 'success' : 'error',
                  res?.ok ? `Sent to ${resolved.target.name}.` : (res?.error ?? 'Could not send that.'),
                );
              })
              .catch(() => useToastStore.getState().addToast('error', 'Could not send that.'));
          } else if (resolved.reason === 'self') {
            useToastStore.getState().addToast('info', 'That is this terminal — name one of the others.');
          } else {
            useToastStore.getState().addToast(
              'warning',
              `More than one agent matches "${resolved.name}": ${resolved.candidates.map((c) => c.name).join(', ')}`,
            );
          }
          return;
        }
      }

      if (!(data === '\r' && userInput && carryHandoff())) {
        emitTerminalInput(session.id, data);
        writeTerminal(session.id, data);
      }

      if (data === '\r') {
        const cmd = cmdBufferRef.current.trim();
        if (cmd) {
          const entry = {
            command: cmd,
            cwd: session.cwd,
            terminalId: currentSession().historyKey || session.id,
            timestamp: Date.now(),
            pinned: false,
            source: session.type === 'agent' ? 'agent' as const : 'terminal' as const,
          };
          // A password, a passphrase or a code typed to a program is not a command: such a line is never kept.
          const start = lineStartRef.current;
          const verdict = typedLineVerdict(term, cmd, start, !!provider());
          if (verdict === 'keep') historyAddEntry(entry);
          else if (verdict === 'unseen') {
            setTimeout(() => {
              if (termRef.current === term && typedLineVerdict(term, cmd, start, false) === 'keep') historyAddEntry(entry);
            }, 300);
          }
        }
        cmdBufferRef.current = '';
        lineStartRef.current = null;
      } else if (data === '\x7f' || data === '\b') {
        cmdBufferRef.current = cmdBufferRef.current.slice(0, -1);
      } else if (data === '\x03') {
        cmdBufferRef.current = '';
        lineStartRef.current = null;
      } else if (data.length === 1 && data >= ' ') {
        if (!cmdBufferRef.current) lineStartRef.current = cursorPlace(term);
        cmdBufferRef.current += data;
      } else if (data.length > 1 && !data.startsWith('\x1b')) {
        if (!cmdBufferRef.current) lineStartRef.current = cursorPlace(term);
        cmdBufferRef.current += data.replace(/\r?\n/g, '');
      }
    });

    // ── The arrows walk what was sent in this terminal, as a shell's history does ──
    // Claude Code's own Up shows every session's messages from the same folder, so it brought back what had been
    // written to the other agents there. Here Up shows this terminal's last message over the agent's input line, Up
    // again the one before, Down the newer ones, and past the newest the person's own draft again: it was never
    // touched, only covered. The message goes into the agent's input when it is edited (any typing, a paste) or sent
    // (Enter): the draft is cleared with Claude Code's own Ctrl+L, the message is pasted, and the key goes on.
    // Nothing is ever sent without the person's Enter.
    let recall: { list: string[]; at: number } | null = null;
    let recallLoading = false;
    let recallWanted = 0;
    const recallInput = () => {
      const live = currentSession();
      if (!live.isActive || provider() !== 'claude' || isStudioAgent() || !terminalAtTail(term)) return null;
      const composer = terminalComposerAt(term);
      // Claude Code draws a rule above its input line; a shell prompt that happens to start with ❯ has none.
      const above = composer ? term.buffer.active.getLine(composer.row - 1)?.translateToString(true) ?? '' : '';
      if (!composer || !/^\s*[─━╭┌]/.test(above)) return null;
      // A command or a file being completed: the arrows belong to its list.
      if (/^\/\S*$/.test(composer.text) || /(?:^|\s)@\S*$/.test(composer.text)) return null;
      const screen = permissionScreen(session.id);
      if (awaitingNativeChoice(session.id, screen ?? undefined, provider())) return null;
      if (screen && /to edit queued messages/i.test(screen)) return null;
      return composer;
    };
    const showRecall = () => {
      const text = recall ? recalledText(recall.list, recall.at) : null;
      const composer = recall ? recallInput() : null;
      const screenEl = term.element?.querySelector<HTMLElement>('.xterm-screen');
      const body = containerRef.current?.parentElement;
      if (!text || !composer || !screenEl || !body) { recall = null; setRecallView(null); return; }
      const buffer = term.buffer.active;
      const row = composer.row - buffer.viewportY;
      if (row < 0 || row >= term.rows) { recall = null; setRecallView(null); return; }
      const screenBox = screenEl.getBoundingClientRect(), bodyBox = body.getBoundingClientRect();
      const cellWidth = screenBox.width / term.cols, cellHeight = screenBox.height / term.rows;
      // The draft under it may take several rows, down to the rule under the input; all of them are covered.
      let rows = 1, ruled = false;
      for (let line = composer.row + 1; line < composer.row + 12 && line - buffer.viewportY < term.rows; line++) {
        if (/^\s*[─━╰└]/.test(buffer.getLine(line)?.translateToString(true) ?? '')) { ruled = true; break; }
        rows++;
      }
      if (!ruled) rows = 1;
      const theme = term.options.theme ?? {};
      setRecallView({ text, rowHeight: cellHeight, rows,
        top: screenBox.top - bodyBox.top + row * cellHeight,
        left: screenBox.left - bodyBox.left + composer.column * cellWidth,
        width: Math.max(cellWidth * 4, screenBox.width - composer.column * cellWidth), gutter: composer.column * cellWidth,
        background: theme.background ?? '#000', foreground: theme.foreground ?? '#fff' });
    };
    const closeRecall = () => { recall = null; recallWanted = 0; setRecallView(null); };
    const takeRecalled = (text: string) => {
      closeRecall();
      studioInput = true;
      term.input('\x0c', true);
      term.input('\x1b[200~' + text + '\x1b[201~', true);
      studioInput = false;
      cmdBufferRef.current = text.replace(/\r?\n/g, '');
      lineStartRef.current = null;
    };
    const sendRecalled = (text: string) => {
      takeRecalled(text);
      const started = currentSession().runtimeProcessId;
      setTimeout(() => {
        const now = currentSession();
        if (cancelled || !now.isActive || now.runtimeProcessId !== started) return;
        studioInput = true; term.input('\r', true); studioInput = false;
      }, new TextEncoder().encode(text).length >= 1024 ? 2000 : 500);
    };
    const openRecall = () => {
      recallWanted++;
      if (recallLoading) return;
      recallLoading = true;
      const live = currentSession();
      void loadRecall({ key: live.historyKey || session.id, sessionId: session.id, provider: provider() ?? 'claude', cwd: live.cwd,
        archive: terminalArchiveId(session.id) ?? retainedTerminalArchive(session.id) ?? live.archiveId })
        .catch(() => [] as string[])
        .then((list) => {
          recallLoading = false;
          const wanted = recallWanted;
          recallWanted = 0;
          // Nothing earlier, or the person went on to something else while it was read: as a shell, nothing happens.
          if (cancelled || !wanted || !list.length || !recallInput()) return;
          recall = { list, at: Math.min(wanted, list.length) - 1 };
          showRecall();
        });
    };
    const RECALL_EDIT_KEYS = new Set(['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab']);
    const recallKey = (ev: KeyboardEvent): boolean | undefined => {
      if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph'].includes(ev.key)) return undefined;
      const plain = !ev.ctrlKey && !ev.altKey && !ev.metaKey;
      const up = plain && !ev.shiftKey && ev.key === 'ArrowUp';
      if (!recall) {
        if (up && ev.isTrusted && (recallLoading || recallInput())) { ev.preventDefault(); openRecall(); return false; }
        if (recallLoading) recallWanted = 0;
        return undefined;
      }
      if (up) { ev.preventDefault(); recall.at = recallUp(recall.at, recall.list.length); showRecall(); return false; }
      if (plain && !ev.shiftKey && ev.key === 'ArrowDown') {
        ev.preventDefault();
        recall.at = recallDown(recall.at);
        if (recall.at < 0) closeRecall(); else showRecall();
        return false;
      }
      if (plain && ev.key === 'Escape') { ev.preventDefault(); closeRecall(); return false; }
      // Ctrl+C leaves the message, as in a shell, and never reaches the agent, where it could stop its work.
      if (ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey && ev.key.toLowerCase() === 'c') { ev.preventDefault(); closeRecall(); return false; }
      const text = recalledText(recall.list, recall.at);
      if (!text) { closeRecall(); return undefined; }
      if (plain && !ev.shiftKey && ev.key === 'Enter') { ev.preventDefault(); sendRecalled(text); return false; }
      const typed = ev.key.length === 1 && (plain || (ev.ctrlKey && ev.altKey));
      const pasted = (ev.ctrlKey || ev.altKey) && !ev.metaKey && ev.key.toLowerCase() === 'v';
      if (typed || pasted || (plain && (RECALL_EDIT_KEYS.has(ev.key) || ev.key === 'Enter'))) { takeRecalled(text); return undefined; }
      // Any other shortcut: the person's own draft is back and the key does what it always does.
      closeRecall();
      return undefined;
    };
    // Output keeps arriving while an agent works: the line is placed again at most once a frame.
    let recallFrame = 0;
    const placeRecall = () => {
      if (!recall || recallFrame) return;
      recallFrame = requestAnimationFrame(() => { recallFrame = 0; if (recall && !cancelled) showRecall(); });
    };
    const recallScreenListener = term.onWriteParsed(placeRecall);
    const recallResizeListener = term.onResize(placeRecall);
    const recallScrollListener = term.onScroll(placeRecall);
    const leaveRecall = () => { if (recall || recallLoading) closeRecall(); };
    term.textarea?.addEventListener('blur', leaveRecall);
    inputHost.addEventListener('mousedown', leaveRecall, true);

    term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
      if (ev.type !== 'keydown') return true;
      if(terminalInsertHeld(session.id))return true;
      const recalled = recallKey(ev);
      if (recalled !== undefined) return recalled;

      if (ev.key === 'F11') return false;

      const isCtrl = ev.ctrlKey || ev.metaKey;
      if (isCtrl && !ev.altKey && ev.key.toLowerCase() === 'f') {
        ev.preventDefault(); ev.stopPropagation(); setShowSearch(true); return false;
      }
      if (ev.isTrusted && ev.shiftKey && ev.key === 'Enter' && isStudioAgent()
        && (!currentSession().isActive || !awaitingNativeChoice(session.id, permissionScreen(session.id) ?? undefined, provider()))) {
        ev.preventDefault(); editStudioTerminalDraft(operatorDraft, '\n'); renderOperatorDraft(); return false;
      }
      const key = ev.key.toLowerCase();
      const swarmAltPaste = ev.isTrusted && ev.altKey && !isCtrl && !ev.shiftKey
        && key === 'v' && isStudioAgent();
      if (!isCtrl && !swarmAltPaste) return true;

      if (key === 'c' && !ev.shiftKey) {
        if (term.hasSelection()) {
          window.spalestudio.clipboardWriteText(term.getSelection());
          term.clearSelection();
          return false;
        }
        return true;
      }

      if (key === 'v' && !ev.shiftKey) {
        ev.preventDefault();
        const trusted = ev.isTrusted;
        void clipboardNow().then((clip) => {
          if (termRef.current !== term) return;
          const files = clip.files ?? [];
          const image = files.length > 0 ? null : clip.imagePath;
          if (pasteOverSsh(session.id, files.length > 0 ? files : image ? [image] : [], (remote) => {
            term.write('\x1b[?2004h', () => { studioInput = trusted; term.paste(remote); studioInput = false; });
          })) return;
          const pasted = files.length > 0 ? formatPathsForTerminal(files) : image;
          if (pasted) {
            term.write('\x1b[?2004h', () => {
              const before = operatorDraft.text.slice(0, operatorDraft.cursor);
              const after = operatorDraft.text.slice(operatorDraft.cursor);
              const insertion = trusted && isStudioAgent()
                ? (/\S$/.test(before) ? ' ' : '') + pasted + (/^\S/.test(after) ? ' ' : '')
                : pasted;
              studioInput = trusted;
              term.paste(insertion); studioInput = false;
            });
            return;
          }
          const text = clip.text;
          if (text) {
            term.write('\x1b[?2004h', () => {
              studioInput = trusted;
              term.paste(text); studioInput = false;
            });
          }
        });
        return false;
      }

      if (key === 'c' && ev.shiftKey) {
        if (term.hasSelection()) {
          window.spalestudio.clipboardWriteText(term.getSelection());
          term.clearSelection();
        }
        return false;
      }

      if (key === 'v' && ev.shiftKey) {
        void clipboardNow().then((clip) => {
          if (termRef.current !== term) return;
          const rawFiles = clip.files ?? [];
          const imgPath = rawFiles.length > 0 ? formatPathsForTerminal(rawFiles) : clip.imagePath;
          if (imgPath) {
            if (!acceptStudioData(imgPath)) writeTerminal(session.id, imgPath);
            return;
          }
          const text = clip.text;
          if (text && !acceptStudioData(text)) writeTerminal(session.id, text);
        });
        return false;
      }

      if (key === 'a' && !ev.shiftKey) {
        term.selectAll();
        return false;
      }

      if (key === 's') return false;

      return true;
    });

    term.attachCustomWheelEventHandler((ev: WheelEvent) => {
      if (ev.deltaY === 0) return true;
      const buffer = term.buffer.active;
      const normalHistory = buffer.type === 'normal' && buffer.baseY > 0
        && !ev.ctrlKey && !ev.altKey && !ev.metaKey;
      if (currentSession().isActive && !ev.shiftKey && !normalHistory) return true;
      const lines =
        ev.deltaMode === 1 ? ev.deltaY
          : ev.deltaMode === 2 ? ev.deltaY * Math.max(term.rows, 1)
            : ev.deltaY / 40;
      term.scrollLines(lines > 0 ? Math.max(1, Math.round(lines)) : Math.min(-1, Math.round(lines)));
      ev.preventDefault();
      return false;
    });

    let mouseDownPos: { x: number; y: number } | null = null;
    const xtermScreen = containerRef.current.querySelector('.xterm-screen') as HTMLElement | null;

    const onMouseDown = (e: MouseEvent) => {
      mouseDownPos = { x: e.clientX, y: e.clientY };
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 0 || !mouseDownPos || !xtermScreen) return;
      const dx = Math.abs(e.clientX - mouseDownPos.x);
      const dy = Math.abs(e.clientY - mouseDownPos.y);
      mouseDownPos = null;
      if (dx > 3 || dy > 3) return;

      setTimeout(() => {
        if (e.defaultPrevented || cancelled || !currentSession().isActive || term.hasSelection()) return;

        const buf = term.buffer.active;
        if (!terminalAtTail(term)) return;

        const rect = xtermScreen.getBoundingClientRect();
        const cellWidth = rect.width / term.cols;
        const cellHeight = rect.height / term.rows;

        const clickRow = Math.floor((e.clientY - rect.top) / cellHeight);
        const clickCol = Math.floor((e.clientX - rect.left) / cellWidth);

        if (clickRow - (buf.baseY - buf.viewportY) !== buf.cursorY) return;

        const line = buf.getLine(buf.cursorY + buf.baseY);
        if (!line) return;
        let lineEnd = 0;
        for (let i = term.cols - 1; i >= 0; i--) {
          const cell = line.getCell(i);
          if (cell && cell.getChars() !== '') { lineEnd = i + 1; break; }
        }

        const targetCol = Math.max(0, Math.min(clickCol, lineEnd));
        const offset = targetCol - buf.cursorX;
        if (offset === 0) return;

        const arrow = offset > 0 ? '\x1b[C' : '\x1b[D';
        if(terminalInsertHeld(session.id))return;
        writeTerminal(session.id, arrow.repeat(Math.abs(offset)));
      }, 15);
    };

    if (xtermScreen) {
      xtermScreen.addEventListener('mousedown', onMouseDown);
      xtermScreen.addEventListener('mouseup', onMouseUp);
    }

    let touchY: number | null = null;
    const rowHeight = () => Math.max(8, (xtermScreen?.clientHeight ?? 0) / Math.max(1, term.rows));
    const onTouchStart = (e: TouchEvent) => { touchY = e.touches.length === 1 ? e.touches[0].clientY : null; };
    const onTouchMove = (e: TouchEvent) => {
      if (touchY === null || e.touches.length !== 1 || !xtermScreen) return;
      e.preventDefault();
      const { clientX, clientY } = e.touches[0];
      const travel = touchY - clientY;
      if (Math.abs(travel) < rowHeight()) return;
      touchY = clientY;
      xtermScreen.dispatchEvent(new WheelEvent('wheel', { deltaY: travel, deltaMode: 0, clientX, clientY, bubbles: true, cancelable: true }));
    };
    const onTouchEnd = () => { touchY = null; };
    if (term.element) term.element.style.touchAction = 'none';
    xtermScreen?.addEventListener('touchstart', onTouchStart, { passive: true });
    xtermScreen?.addEventListener('touchmove', onTouchMove, { passive: false });
    xtermScreen?.addEventListener('touchend', onTouchEnd);
    xtermScreen?.addEventListener('touchcancel', onTouchEnd);

    term.textarea?.addEventListener('focus', () => {
      setActive(session.id);
    });


    const removeExitListener = window.spalestudio.onTerminalExit((id) => {
      if (id === session.id) {
        const latest = useTerminalStore.getState().sessions.find(item => item.id === id);
        if (latest?.type === 'agent') {
          void recoverEndedAgent(id).then(recovered => {
            if (cancelled) return;
            if (recovered) { setSpaceStartFailed(false); setSpaceNativeStarted(true); }
            else if (startupPending || !viewportReady.current) setSpaceStartFailed(true);
            finishStartup();
          }).catch(() => {
            if (!cancelled) { setSpaceStartFailed(true); finishStartup(); }
          });
        } else {
          useTerminalStore.setState(state => ({ sessions: state.sessions.map(item => item.id === id
            ? { ...item, isActive: false, runtimeState: 'ended' as const } : item) }));
          finishStartup();
        }
      }
    });

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    let resizeRaf: number | null = null;
    let remoteResizeTimer: ReturnType<typeof setTimeout> | null = null;

    let lastSentCols = -1;
    let lastSentRows = -1;

    const fitLocal = (): boolean => {
      if (cancelled) return false;
      try {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return false;
        if (!initialFitComplete && fitAttempts >= maxFitAttempts) {
          tryInitialFit();
          return initialFitComplete;
        }
        fitTerminalViewport(term, fitAddon, containerRef.current);
        return true;
      } catch {
        return false;
      }
    };

    const notifyPty = () => {
      if (!currentSession().isActive) return;
      if (cancelled) return;
      const t = termRef.current;
      if (!t) return;
      if (t.cols === lastSentCols && t.rows === lastSentRows) return;
      if (terminalRemote(session.id)) {
        if (remoteResizeTimer) clearTimeout(remoteResizeTimer);
        remoteResizeTimer = setTimeout(() => { remoteResizeTimer = null; sendSize(); }, REMOTE_RESIZE_SETTLE_MS);
        return;
      }
      sendSize();
    };
    const sendSize = () => {
      if (cancelled || !currentSession().isActive) return;
      const t = termRef.current;
      if (!t || (t.cols === lastSentCols && t.rows === lastSentRows)) return;
      lastSentCols = t.cols;
      lastSentRows = t.rows;
      resizeLivePty(t.cols, t.rows);
    };

    const redraw = () => {
      if (cancelled) return;
      const t = termRef.current;
      if (!t) return;
      try {
        t.refresh(0, t.rows - 1);
      } catch {
      }
    };

    const fitFontToPane = () => {
      const term = termRef.current;
      const el = containerRef.current;
      if (!term || !el) return;
      const width = el.clientWidth;
      if (!width) return;

      const wanted = terminalPaneFontSize(useSettingsStore.getState().settings.terminal.fontSize, width);

      if (term.options.fontSize !== wanted) preserveTerminalViewport(term, () => { term.options.fontSize = wanted; }, true);
    };

    const doFit = () => {
      resizeRaf = null;
      if (cancelled) return;
      fitFontToPane();
      if (fitLocal()) notifyPty();
    };

    const resizeObserver = new ResizeObserver(() => {
      if (resizeRaf === null) resizeRaf = requestAnimationFrame(doFit);
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(redraw, 100);
    });

    const onWindowVisible = () => {
      if (document.visibilityState === 'visible') redraw();
    };
    document.addEventListener('visibilitychange', onWindowVisible);
    window.addEventListener('focus', redraw);

    resizeObserver.observe(containerRef.current);
    if (containerRef.current.parentElement) {
      resizeObserver.observe(containerRef.current.parentElement);
    }

    return () => {
      cancelled = true;
      startWaiter.abort();
      if (initialFitTimer) clearTimeout(initialFitTimer);
      if (initialFitRaf) cancelAnimationFrame(initialFitRaf);
      if (resizeTimer) clearTimeout(resizeTimer);
      if (remoteResizeTimer) clearTimeout(remoteResizeTimer);
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      if (viewportReady.current) rememberTerminalViewport(session.id, term, ioEpoch);
      releaseTail();
      releaseTerminalView(session.id, term, ioEpoch);
      for (const name of ['keydown', 'keypress', 'input', 'paste']) inputHost.removeEventListener(name, trustedInput, true);
      inputHost.removeEventListener('compositionstart', compositionStart, true);
      inputHost.removeEventListener('compositionend', compositionEnd, true);
      if (compositionTimer) clearTimeout(compositionTimer);
      if (inputEventTimer) clearTimeout(inputEventTimer);
      unregisterOperator();
      if (guiPorts.current === inputPorts) guiPorts.current = null;
      operatorReadinessListener.dispose();
      recallScreenListener.dispose(); recallResizeListener.dispose(); recallScrollListener.dispose();
      if (recallFrame) cancelAnimationFrame(recallFrame);
      term.textarea?.removeEventListener('blur', leaveRecall);
      inputHost.removeEventListener('mousedown', leaveRecall, true);
      setRecallView(null);
      stopBusyWatch();
      if (insertOperatorDraft.current === insertFromStudio) insertOperatorDraft.current = null;
      searchResultsListener.dispose();
      startupParserListener.dispose();
      removeStartupListener();
      removeExitListener();
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', onWindowVisible);
      window.removeEventListener('focus', redraw);
      if (xtermScreen) {
        xtermScreen.removeEventListener('mousedown', onMouseDown);
        xtermScreen.removeEventListener('mouseup', onMouseUp);
        xtermScreen.removeEventListener('touchstart', onTouchStart);
        xtermScreen.removeEventListener('touchmove', onTouchMove);
        xtermScreen.removeEventListener('touchend', onTouchEnd);
        xtermScreen.removeEventListener('touchcancel', onTouchEnd);
      }
      unwatchAgentScreen(session.id, term);
      if (terminalInstances.get(session.id) === term) terminalInstances.delete(session.id);
      if (terminalSerializeAddons.get(session.id) === serializeAddon) terminalSerializeAddons.delete(session.id);
      if (termRef.current === term) { termRef.current = null; fitAddonRef.current = null; searchAddonRef.current = null; }
      if (graphics.current === ownedGraphics) graphics.current = null;
      prepareTerminalDisposal(term);
      webglAddon?.dispose();
      term.dispose();
    };
  }, [session.id, cold, operatorDraft]);

  useEffect(() => {
    const term = termRef.current;
    const host = containerRef.current;
    if (!followOutputOnShow || !term || !host) return;
    const panel = host.closest('.terminal-panel');
    const saved = retainedTerminalViewport(session.id);
    let reading = !!saved && !saved.following;
    followReading.current = reading;
    let stopped = false;
    let windowFocused = document.hasFocus();
    let awayAt: number | null = null;
    let manualUntil = 0;
    let pointerDown = false;
    let readingExplicit = false;
    let awayTimer: ReturnType<typeof setTimeout> | undefined;
    const readingAwayMs = 15_000;
    const atBottom = () => terminalAtTail(term);
    const focused = () => windowFocused && document.visibilityState === 'visible'
      && presented.current && !!panel?.contains(document.activeElement);
    const setReading = (value: boolean, explicit = false) => {
      reading = value; followReading.current = value;
      readingExplicit = value ? explicit : false;
      awayAt = value && !explicit && !focused() ? Date.now() : null;
      if (awayTimer) { clearTimeout(awayTimer); awayTimer = undefined; }
    };
    const follow = () => {
      if (stopped || !viewportReady.current || replayingInput.current || historyOperation.current
        || !useTerminalStore.getState().sessions.find(item => item.id === session.id)?.isActive) return;
      if (reading && !readingExplicit) {
        if (awayAt !== null && Date.now() - awayAt >= readingAwayMs) setReading(false);
        else if (focused()) {
          awayAt = null;
          if (awayTimer) { clearTimeout(awayTimer); awayTimer = undefined; }
        } else {
          awayAt ??= Date.now();
          const remaining = readingAwayMs - (Date.now() - awayAt);
          if (remaining <= 0) setReading(false);
          else if (!awayTimer) awayTimer = setTimeout(() => { awayTimer = undefined; follow(); }, remaining);
        }
      }
      if (!reading && !term.hasSelection() && !searchInputRef.current && !atBottom()) showTerminalTail(term);
    };
    const afterFocus = () => queueMicrotask(follow);
    const onWindowFocus = () => { windowFocused = true; follow(); };
    const onWindowBlur = () => { windowFocused = false; pointerDown = false; follow(); };
    const onWheel = (event: WheelEvent) => {
      manualUntil = Date.now() + 250;
      if (event.deltaY < 0) setReading(true, true);
    };
    const onPointerDown = () => { pointerDown = true; };
    const onPointerUp = () => { pointerDown = false; };
    const onScrollKey = (event: KeyboardEvent) => {
      if (event.key === 'PageUp' || event.key === 'Home') { manualUntil = Date.now() + 250; setReading(true, true); }
      else if (event.key === 'PageDown' || event.key === 'End') manualUntil = Date.now() + 250;
    };
    const scrollListener = term.onScroll(() => {
      if (stopped || !viewportReady.current || replayingInput.current || historyOperation.current) return;
      if (atBottom()) setReading(false);
      else if (pointerDown || Date.now() <= manualUntil) { setReading(true, true); follow(); }
    });
    const parsedListener = term.onWriteParsed(follow);
    host.addEventListener('wheel', onWheel, { capture: true, passive: true });
    host.addEventListener('pointerdown', onPointerDown, true);
    host.addEventListener('keydown', onScrollKey, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('focusin', afterFocus);
    document.addEventListener('focusout', afterFocus);
    document.addEventListener('visibilitychange', follow);
    return () => {
      stopped = true;
      if (awayTimer) clearTimeout(awayTimer);
      scrollListener.dispose(); parsedListener.dispose();
      host.removeEventListener('wheel', onWheel, true);
      host.removeEventListener('pointerdown', onPointerDown, true);
      host.removeEventListener('keydown', onScrollKey, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('focusin', afterFocus);
      document.removeEventListener('focusout', afterFocus);
      document.removeEventListener('visibilitychange', follow);
    };
  }, [session.id, cold, operatorDraft, followOutputOnShow]);

  const [jumpToLatest, setJumpToLatest] = useState(false);
  useEffect(() => {
    const term = termRef.current;
    const host = containerRef.current;
    if (!term || !host) return;
    const settleMs = 1_500;
    let stopped = false;
    let away = false;
    let baseline = '';
    let unseen = false;
    let shown = false;
    let pointerDown = false;
    let gestureAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const atBottom = () => {
      const buffer = term.buffer.active;
      return buffer.type !== 'normal' || terminalAtTail(term);
    };
    const bottomScreen = () => {
      const buffer = term.buffer.active;
      let text = `${buffer.length}\n`;
      for (let y = buffer.baseY; y < buffer.baseY + term.rows; y++) text += `${buffer.getLine(y)?.translateToString(true) ?? ''}\n`;
      return text;
    };
    const show = (value: boolean) => { if (shown !== value) { shown = value; setJumpToLatest(value); } };
    const reveal = () => {
      timer = undefined;
      if (stopped || !away || !unseen) return;
      const wait = gestureAt + settleMs - Date.now();
      if (pointerDown || wait > 0) { timer = setTimeout(reveal, pointerDown ? 250 : wait); return; }
      show(true);
    };
    const sync = (wrote = false) => {
      if (stopped || !viewportReady.current || replayingInput.current || historyOperation.current) return;
      if (atBottom()) {
        if (!away) return;
        away = false; unseen = false; baseline = '';
        if (timer) { clearTimeout(timer); timer = undefined; }
        show(false);
        return;
      }
      if (!away) { away = true; baseline = bottomScreen(); return; }
      if (wrote && !unseen && bottomScreen() !== baseline) {
        unseen = true; baseline = '';
        timer ??= setTimeout(reveal, Math.max(0, gestureAt + settleMs - Date.now()));
      }
    };
    const onViewportScroll = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; sync(); });
    };
    const onGesture = () => { gestureAt = Date.now(); };
    const onPointerDown = () => { pointerDown = true; gestureAt = Date.now(); };
    const onPointerUp = () => { if (pointerDown) { pointerDown = false; gestureAt = Date.now(); } };
    const onKey = (event: KeyboardEvent) => {
      if (['PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) gestureAt = Date.now();
    };
    const scrollListener = term.onScroll(() => sync());
    const parsedListener = term.onWriteParsed(() => sync(true));
    host.addEventListener('scroll', onViewportScroll, true);
    host.addEventListener('wheel', onGesture, { capture: true, passive: true });
    host.addEventListener('pointerdown', onPointerDown, true);
    host.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
      scrollListener.dispose(); parsedListener.dispose();
      host.removeEventListener('scroll', onViewportScroll, true);
      host.removeEventListener('wheel', onGesture, true);
      host.removeEventListener('pointerdown', onPointerDown, true);
      host.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      setJumpToLatest(false);
    };
  }, [session.id, cold, operatorDraft]);
  const showLatestOutput = useCallback(() => {
    const term = termRef.current;
    if (!term) return;
    showTerminalTail(term);
    if (!searchInputRef.current) term.focus();
  }, []);

  useEffect(() => {
    if (termRef.current) termRef.current.options.disableStdin = !liveSession.isActive && !operatorContext;
    if (liveSession.runtimeState === 'shell' && liveSession.isActive) {
      setSpaceStartFailed(false); setSpaceNativeStarted(true); setStartupBusy(false);
      useTerminalStore.setState(state => {
        const current = state.sessions.find(item => item.id === session.id);
        if (current !== liveSession || current.type !== 'terminal' || !current.isActive
          || current.runtimeState !== 'shell' || current.launchState === undefined) return state;
        return { sessions: state.sessions.map(item => item === current ? { ...item, launchState: undefined } : item) };
      });
    }
  }, [session.id, liveSession.type, liveSession.isActive, liveSession.runtimeState, liveSession.archiveId, liveSession.launchState, cold, !!operatorContext]);

  useEffect(() => {
    if (visible && !cold) graphics.current?.restore();
    else graphics.current?.release();
  }, [visible, cold]);

  useEffect(() => {
    const box = containerRef.current;
    const rect = box?.getBoundingClientRect();
    const shown = visible && !document.hidden && !!rect && rect.width > 0 && rect.height > 0
      && !!box && getComputedStyle(box).visibility !== 'hidden' && !box.closest('[hidden], [inert]');
    const now = Date.now();
    if (shown) lastVisibleAt.current = now;
    if (historyOperation.current || historyBusy || now - historyFailureAt.current < 60_000) return;
    if (shown && cold) { setRetention('hot'); return; }
    const term = termRef.current;
    if (!term) return;
    const policy = resourceSnapshot?.settings;
    const restore = retention === 'warm' && (shown || policy?.releaseInactive === false
      || (!liveSession.isActive && policy?.completedTerminalRetention === 'full'));
    if (restore) {
      activateWarmTerminal(term, settings.terminal.scrollback);
      setRetention('hot'); graphics.current?.restore();
      return;
    }
    const coolCompleted = retention === 'warm' && !liveSession.isActive && !shown
      && policy?.releaseInactive && policy.moveToDisk && policy.completedTerminalRetention !== 'full'
      && (policy.completedTerminalRetention !== 'recent' || now - lastVisibleAt.current >= policy.completedTerminalMinutes * 60_000);
    if (!restore && !coolCompleted && (!policy?.releaseInactive || !policy.moveToDisk || shown || retention !== 'hot'
      || now - lastVisibleAt.current < (resourceSnapshot?.budgets.hiddenTerminalAfterSec ?? policy.hiddenTerminalAfterSec) * 1000)) return;
    if (!restore && !liveSession.isActive && policy?.completedTerminalRetention === 'full') return;
    if (!restore && !liveSession.isActive && policy?.completedTerminalRetention === 'recent'
      && now - lastVisibleAt.current < policy.completedTerminalMinutes * 60_000) return;
    const serializer = terminalSerializeAddons.get(session.id);
    if (!serializer) return;
    historyOperation.current = true;
    const signal = historyAbort.current.signal;
    const operation = coolCompleted
      ? window.spalestudio.terminalArchiveFlush(retainedTerminalArchive(session.id)!).then(status => { if (status.error || status.durableSeq === null) throw new Error(status.error || 'Terminal history is not durable'); })
      : checkpointTerminal(session.id, term, () => serializer.serialize(), signal);
    void operation.then(() => {
      if (signal.aborted || termRef.current !== term) return;
      setSavedHistoryAvailable(true);
      if (!liveSession.isActive) setRetention('cold');
      else {
        graphics.current?.release();
        term.options.scrollback = Math.min(settings.terminal.scrollback, policy?.backgroundScrollback ?? 256);
        setRetention('warm');
      }
    }).catch(error => {
      if (signal.aborted) return;
      historyFailureAt.current = Date.now();
      useToastStore.getState().addToast('error', `Terminal cache was kept because its history could not be saved: ${String(error)}`);
    }).finally(() => {
      historyOperation.current = false;
      if (!signal.aborted) setHistoryBusy(false);
    });
  }, [resourceSnapshot, activeId, visible, retention, cold, historyBusy, session.id, settings.terminal.scrollback, liveSession.isActive]);

  const loadSavedHistory = async () => {
    const term = termRef.current;
    if (!term || historyOperation.current || !retainedTerminalArchive(session.id)) return;
    const operation = new AbortController(); requestedHistoryAbort.current = operation;
    const cancel = () => operation.abort();
    const sessionSignal = historyAbort.current.signal;
    sessionSignal.addEventListener('abort', cancel, { once: true });
    historyOperation.current = true; setHistoryBusy(true); setHistoryFailed(false);
    try {
      await restoreTerminalHistory(session.id, term, settings.terminal.scrollback, value => { replayingInput.current = value; }, operation.signal, false, { readOnly: !liveSession.isActive });
      if (operation.signal.aborted || termRef.current !== term) return;
      setSavedHistoryAvailable(false); setRetention('hot'); graphics.current?.restore();
      try {
        if (termRef.current) fitTerminalViewport(termRef.current, fitAddonRef.current, containerRef.current);
        const pty = ptyGeometry(term.cols, term.rows);
        resizeLivePty(jiggleColumns(pty.cols), pty.rows, true);
        resizeLivePty(pty.cols, pty.rows);
        term.refresh(0, term.rows - 1);
      } catch { }
    } catch (error) {
      if (!operation.signal.aborted) {
        historyFailureAt.current = Date.now();
        setHistoryFailed(true);
        reportDiagnostic('history-replay-failed', 'Could not display saved terminal history', 'The current terminal remains available. Its saved history has not been deleted.', session.id, technicalDetails(error,'history','replay-history'));
      }
    } finally {
      sessionSignal.removeEventListener('abort', cancel);
      requestedHistoryAbort.current = null; historyOperation.current = false;
      if (!sessionSignal.aborted) setHistoryBusy(false);
    }
  };

  useEffect(() => {
    if (!visible || cold || !savedHistoryAvailable || historyBusy || historyOperation.current
      || !viewportReady.current || Date.now() - historyFailureAt.current < 60_000) return;
    const box = containerRef.current;
    const rect = box?.getBoundingClientRect();
    if (document.hidden || !box || !rect?.width || !rect.height
      || getComputedStyle(box).visibility === 'hidden' || box.closest('[hidden], [inert]')) return;
    void loadSavedHistory();
  }, [visible, cold, savedHistoryAvailable, historyBusy, retention, session.id, resourceSnapshot]);

  useEffect(() => {
    const archiveId = retainedTerminalArchive(session.id);
    if (!archiveId || !resourceSnapshot) return;
    let disposed = false;
    void window.spalestudio.terminalArchiveStatus(archiveId).then(status => {
      if (disposed) return;
      if (!status.error) {
        const notices = useNotificationStore.getState();
        for (const item of notices.history) if (item.type === 'storage-error' && item.sessionId === session.id) { notices.dismiss(item.id); notices.markRead(item.id); }
        return;
      }
      if (Date.now() - historyFailureAt.current < 60_000) return;
      historyFailureAt.current = Date.now();
      useNotificationStore.getState().notify({ type: 'storage-error', priority: 'high',
        title: 'Terminal history cannot be saved',
        body: 'Output is retained while saving retries. Check the app data drive. ' + status.error,
        source: 'Storage', sessionId: session.id, ttlMs: 15_000 });
    }).catch(() => {});
    return () => { disposed = true; };
  }, [resourceSnapshot, retention, session.id]);

  useEffect(() => {
    const term = termRef.current;
    if (!term || !visible) return;
    const release = acquireTerminalScreen(session.id);
    const parsed = term.onWriteParsed(() => {
      const buffer = term.buffer.active;
      const lines: string[] = [];
      for (let i = Math.max(0, buffer.length - 200); i < buffer.length; i++) {
        const row = buffer.getLine(i);
        if (!row) continue;
        const text = row.translateToString(true);
        if (row.isWrapped && lines.length) lines[lines.length - 1] += text;
        else lines.push(text);
      }
      recordTerminalScreen(session.id, lines);
    });
    return () => { parsed.dispose(); release(); };
  }, [session.id, visible, cold]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = getTerminalTheme();
    }
  }, [getTerminalTheme]);

  const { fontFamily, fontSize, lineHeight, cursorStyle, cursorBlink, scrollback } = settings.terminal;
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;

    const wantedFontSize = terminalPaneFontSize(fontSize, containerRef.current?.clientWidth ?? 0);

    let cellSizeChanged = false;
    if (term.options.fontFamily !== fontFamily) {
      term.options.fontFamily = fontFamily;
      cellSizeChanged = true;
    }
    if (term.options.fontSize !== wantedFontSize) {
      term.options.fontSize = wantedFontSize;
      cellSizeChanged = true;
    }
    if (term.options.lineHeight !== lineHeight) {
      term.options.lineHeight = lineHeight;
      cellSizeChanged = true;
    }

    if (term.options.cursorStyle !== cursorStyle) term.options.cursorStyle = cursorStyle;
    const wantBlink = lowCpu ? false : cursorBlink;
    if (term.options.cursorBlink !== wantBlink) term.options.cursorBlink = wantBlink;
    const retainedLines = retention === 'warm' ? Math.min(scrollback, resourceSnapshot?.settings.backgroundScrollback ?? 256) : scrollback;
    if (term.options.scrollback !== retainedLines) term.options.scrollback = retainedLines;

    if (!cellSizeChanged) return;
    try {
      if (termRef.current) fitTerminalViewport(termRef.current, fitAddonRef.current, containerRef.current);
      resizeLivePty(term.cols, term.rows);
    } catch { }
  }, [fontFamily, fontSize, lineHeight, cursorStyle, cursorBlink, scrollback, session.id,
    lowCpu, retention, resourceSnapshot?.settings.backgroundScrollback]);


  useEffect(() => {
    if (visible && isFocused && termRef.current && fitAddonRef.current) {
      if (shouldStealFocus(containerRef.current)) termRef.current.focus();
      const timer = setTimeout(() => {
        try {
          const rect = containerRef.current?.getBoundingClientRect();
          if (rect && rect.width > 0 && rect.height > 0) {
            if (termRef.current) fitTerminalViewport(termRef.current, fitAddonRef.current, containerRef.current);
            if (termRef.current) {
              resizeLivePty(termRef.current.cols, termRef.current.rows);
            }
          }
        } catch {
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isFocused, visible, session.id]);

  useEffect(() => {
    const wasVisible = previousVisibility.current;
    previousVisibility.current = visible;
    if (!visible) {
      termRef.current?.blur();
      return;
    }
    if (wasVisible) return;
    const frame = requestAnimationFrame(() => {
      const term = termRef.current;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!term || !rect || rect.width <= 0 || rect.height <= 0) return;
      try {
        if (termRef.current) fitTerminalViewport(termRef.current, fitAddonRef.current, containerRef.current);
        resizeLivePty(term.cols, term.rows);
        term.refresh(0, term.rows - 1);
      } catch { }
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, session.id]);

  useEffect(() => {
    if (!visible || historyBusy || !showLatestRequested.current) return;
    const frame = requestAnimationFrame(() => {
      const term = termRef.current;
      if (!term || !viewportReady.current || historyOperation.current) return;
      term.write('', () => {
        if (termRef.current !== term || !presented.current || !showLatestRequested.current) return;
        showLatestRequested.current = false;
        if (!followReading.current) showTerminalTail(term);
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, historyBusy, cold, session.id, followOutputOnShow]);

  useEffect(() => {
    if (!fitAddonRef.current || !termRef.current) return;
    const timer = setTimeout(() => {
      try {
        if (termRef.current) fitTerminalViewport(termRef.current, fitAddonRef.current, containerRef.current);
        if (termRef.current) {
          resizeLivePty(termRef.current.cols, termRef.current.rows);
        }
      } catch {
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [isFullscreen, session.id]);

  useEffect(() => {
    if (!showSearch) return;
    searchInputRef.current?.focus();
  }, [showSearch]);
  useEffect(() => {
    if (!showSearch || !searchQuery) {
      searchAddonRef.current?.clearDecorations(); setSearchFound(null); searchAwaitingFirstMatch.current = false; return;
    }
    searchAwaitingFirstMatch.current = false;
    const found = searchAddonRef.current?.findNext(searchQuery, { ...terminalSearchOptions, incremental: true }) ?? false;
    setSearchFound(found);
    searchAwaitingFirstMatch.current = !found;
  }, [searchQuery, showSearch]);

  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashStatus = useCallback((text: string, sticky = false) => {
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    setTransferStatus(text);
    if (!sticky) statusTimerRef.current = setTimeout(() => setTransferStatus(null), 2400);
  }, []);
  useEffect(() => () => { if (statusTimerRef.current) clearTimeout(statusTimerRef.current); }, []);

  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const renamingRef = useRef(false);

  const startRename = useCallback(() => {
    setRenameValue(liveSession.name);
    renamingRef.current = true;
    setRenaming(true);
  }, [liveSession.name]);

  const commitRename = useCallback(() => {
    if (!renamingRef.current) return;
    renamingRef.current = false;
    setRenaming(false);
    renameSession(session.id, renameValue);
  }, [session.id, renameValue]);

  const cancelRename = useCallback(() => {
    renamingRef.current = false;
    setRenaming(false);
  }, []);

  const permissionChangePending = useRef(false);
  const handleToggleAutoMode = useCallback(async () => {
    if (permissionChangePending.current || liveSession.type !== 'agent') return;
    permissionChangePending.current = true;
    const enabled = !tileAutoOn(liveSession);
    const want = enabled ? 'on' : 'off';
    try {
      if (supportsAgentMode(liveSession.cliId)) {
        flashStatus(enabled ? 'Switching to auto mode...' : 'Switching to manual mode...', true);
        const result = await setAgentMode(session.id, liveSession.cliId, want);
        if (result !== want) throw new Error('The CLI did not confirm its permission mode. Check its mode selector and try again.');
        // The mode its screen shows is the one the tile keeps (lib/agent-mode-memory.ts); only a screen not read yet
        // leaves it to this switch.
        const shown = useAgentScreenStore.getState().byId[session.id]?.mode;
        if (shown) keepTileMode(session.id, shown);
        else useTerminalStore.setState(state => ({sessions:state.sessions.map(row => row.id === session.id ? {...row,autoAccept:enabled,permission:undefined} : row)}));
        flashStatus(enabled ? 'Auto mode enabled in the CLI' : 'Manual mode enabled in the CLI');
        return;
      }
      const restart = await import('../../lib/permission-restart');
      const plan = await restart.preparePermissionRestart(liveSession,enabled);
      const description = (plan.canResume ? 'Your saved conversation will continue.' : 'No exact saved conversation is available. A new conversation will start; saved terminal history is kept.')
        + (isFloating ? ' The terminal will return to its SpaleSpace.' : '');
      const confirmed = await window.spalestudio.showConfirmDialog(enabled ? 'Restart with automatic permissions?' : 'Restart with manual permissions?',
        'This CLI applies permissions when it starts. Restarting stops its current task. ' + description, 'Restart and change mode');
      if (!confirmed) return;
      flashStatus('Restarting with the selected permission mode...',true);
      const next = await restart.restartWithPermissions(plan);
      if (isFloating && onPermissionRestart) onPermissionRestart(next);
      else useTerminalStore.getState().setActive(next.id);
    } catch (error) {
      flashStatus(error instanceof Error ? error.message : 'The permission mode could not be changed.');
    } finally { permissionChangePending.current = false; }
  }, [liveSession,session.id,flashStatus,isFloating,onPermissionRestart]);

  const changeFolder = useCallback(async () => {
    const picked = await pickFolder({ title: 'Change folder', startIn: liveSession.cwd, key: 'terminalCwd' });
    if (!picked || picked === liveSession.cwd) return;

    if (liveSession.type !== 'agent') {
      cdSession(session.id, picked);
      flashStatus(`Moved to ${picked}`);
      termRef.current?.focus();
      return;
    }

    const ok = await window.spalestudio.showConfirmDialog(
      'Move to another folder',
      `${liveSession.name} is running in ${liveSession.cwd}. An agent cannot change folder while it runs, so it has to start again in ${picked} — this conversation ends.`,
      'Restart here',
    );
    if (!ok) return;
    flashStatus('Starting again in the new folder…', true);
    try {
      await restartSessionIn(session.id, picked);
      flashStatus(`Now running in ${picked}`);
    } catch (err) {
      flashStatus(`Could not start there: ${(err as Error).message}`);
    }
  }, [liveSession.cwd, liveSession.name, liveSession.type, session.id, flashStatus]);

  const switchCli = useCallback(async (choice: AgentChoice) => {
    const sshCli = useSshLaunchStore.getState().cliBySession[session.id];
    const remote = !!liveSession.ssh?.computer && !!sshCli;
    const provider = sshCli ?? (liveSession.cliId && liveSession.cliId !== 'unknown' ? liveSession.cliId : 'claude');
    const from = getAgentCli(provider)?.name ?? 'The agent';
    const to = choice.label;
    const archive = terminalArchiveId(session.id) ?? liveSession.archiveId;
    if ((asking || tileTurnRunning(session.id, archive, provider)) && !await window.spalestudio.showConfirmDialog(
      `Switch to ${to}`,
      `${from} is still working in ${liveSession.name}. Switching stops that task; ${to} carries on with this conversation.`,
      `Switch to ${to}`,
    )) return;
    flashStatus(`Starting ${to}…`, true);
    try {
      let args: string[] = [];
      if (choice.model) {
        args = modelLaunchArgs(choice.model, await useCliCapsStore.getState().ensureLoaded(choice.cli));
        if (!args.length) throw new Error(`${getAgentCli(choice.cli)?.name ?? choice.cli} cannot be started on a chosen model`);
      }
      const reports = reportedMessages(session.id, archive);
      const reported: HistoryMessage[] = reports.map(message => ({ id: message.id, role: message.role, text: message.text }));
      const current = await readTileConversation(provider, terminalRemote(session.id) ? null : tileConversation(session.id, archive, provider), reported);
      const earlier = tileTranscript(session.id, current);
      const handoff = { from: agentWithModel(from, current), to, earlier };
      if (remote) {
        const { switchRemoteAgent } = await import('../../lib/ssh-open');
        await switchRemoteAgent(session.id, choice.cli, args);
        noteShortcutStart(session.id, choice.shortcutId);
        if (earlier.length) { startTileHandoff(session.id, { ...handoff, ...(reports.length ? { splitAfter: reports[reports.length - 1].id } : {}) }); void saveTileHandoffFile(session.id); }
      } else {
        const next = await switchSessionCli(session.id, choice.cli, args);
        noteShortcutStart(next, choice.shortcutId);
        if (earlier.length) { startTileHandoff(next, handoff, session.id); void saveTileHandoffFile(next); }
      }
      flashStatus(earlier.length ? `${to} carries on with this conversation` : `${to} is starting here`);
    } catch (err) {
      flashStatus(`Could not start ${to}: ${(err as Error).message}`);
    }
  }, [asking, liveSession.archiveId, liveSession.cliId, liveSession.name, liveSession.ssh?.computer, session.id, flashStatus]);

  const capturedSelectionRef = useRef<string>('');
  const menuClipboardRef = useRef<Promise<ClipboardSnapshot | null | undefined>>(Promise.resolve(undefined));

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    contextMenuInputTrusted.current = e.nativeEvent.isTrusted;
    e.preventDefault();
    setActive(session.id);
    capturedSelectionRef.current = termRef.current?.getSelection() || '';
    menuClipboardRef.current = Promise.resolve(window.spalestudio.clipboardSnapshot?.()).catch(() => null);
    setCtxMenu({ x: e.clientX, y: e.clientY });
  }, [session.id, setActive]);

  const ctxMenuItems: ContextMenuItem[] = useMemo(() => {
    const sel = capturedSelectionRef.current;
    const hasSel = sel.length > 0;

    return [
      {
        label: 'Rename…',
        onClick: startRename,
      },
      {
        label: 'Change folder…',
        onClick: () => { void changeFolder(); },
      },
      { divider: true },
      {
        label: 'Copy',
        shortcut: 'Ctrl+C',
        onClick: () => {
          if (sel) window.spalestudio.clipboardWriteText(sel);
        },
        disabled: !hasSel,
      },
      {
        label: 'Paste',
        shortcut: 'Ctrl+V',
        onClick: () => { void menuClipboardRef.current.then((clip) => {
          if (!termRef.current) return;
          const menuFiles = clip ? clip.files ?? [] : window.spalestudio.clipboardReadFiles?.() ?? [];
          const menuImage = menuFiles.length > 0 ? null : clip ? clip.imagePath : window.spalestudio.clipboardReadImage();
          if (pasteOverSsh(session.id, menuFiles.length > 0 ? menuFiles : menuImage ? [menuImage] : [], (remote) => {
            termRef.current?.write('\x1b[?2004h', () => { termRef.current?.paste(remote); });
          }, flashStatus)) return;
          const imgPath = menuFiles.length > 0 ? formatPathsForTerminal(menuFiles) : menuImage;
          if (imgPath) {
            if(retainHeldTerminalInput(session.id,imgPath))return;
            if (contextMenuInputTrusted.current && insertOperatorDraft.current?.(imgPath)) return;
            termRef.current.write('\x1b[?2004h', () => {
              termRef.current!.paste(imgPath);
            });
            return;
          }
          const text = clip ? clip.text : window.spalestudio.clipboardReadText();
          if (text) {
            if(retainHeldTerminalInput(session.id,text))return;
            if (contextMenuInputTrusted.current && insertOperatorDraft.current?.(text)) return;
            termRef.current.write('\x1b[?2004h', () => {
              termRef.current!.paste(text);
            });
          }
        }); },
      },
      { divider: true },
      {
        label: 'Select All',
        shortcut: 'Ctrl+A',
        onClick: () => termRef.current?.selectAll(),
      },
      {
        label: 'Clear Terminal',
        shortcut: 'Ctrl+Shift+K',
        onClick: () => termRef.current?.clear(),
      },
      { divider: true },
      {
        label: 'Search',
        shortcut: 'Ctrl+F',
        onClick: () => setShowSearch(true),
      },
      ...(import.meta.env.DEV ? [{ label: 'Terminal diagnostics (dev)', onClick: () => { void readDebug(); } }] : []),
    ];
  }, [ctxMenu, session.id, startRename, changeFolder]);

  const setChatView = useCallback((chat: boolean) => {
    if (chat) setShowSearch(false);
    useTerminalStore.getState().setGuiMode(session.id, chat);
  }, [session.id]);
  const sendChat = useCallback(async (text: string): Promise<void> => {
    const ports = guiPorts.current;
    if (!ports) throw new Error('This agent is not ready yet. Your message was kept.');
    const wire = tileHandoffWire(session.id, text);
    if (wire === text) { await sendAgentGuiInput(session.id, text, ports); return; }
    try {
      await sendAgentGuiInput(session.id, wire, ports);
    } catch (error) {
      // The message check judges the whole text; when only the earlier conversation trips it, the message goes alone.
      if (!String((error as Error)?.message ?? error).startsWith('Message not sent: ')) throw error;
      await sendAgentGuiInput(session.id, text, ports);
    }
    markTileHandoffSent(session.id);
  }, [session.id]);
  const interruptChat = useCallback(() => {
    const archiveId = guiPorts.current?.archiveId();
    if (!archiveId) return;
    void window.spalestudio.terminalGuiInterrupt(session.id, archiveId).catch(error => {
      useToastStore.getState().addToast('error', `The stop could not be confirmed. Open the terminal to check: ${String(error)}`);
    });
  }, [session.id]);
  useEffect(() => (chatAvailable ? registerTileSender(session.id, { send: sendChat, interrupt: interruptChat }) : undefined),
    [chatAvailable, session.id, sendChat, interruptChat]);

  const handleBodyClick = useCallback((event: React.MouseEvent) => {
    if ((event.target as HTMLElement).closest('input, button, textarea, [contenteditable], [role="search"]')) return;
    setActive(session.id);
    termRef.current?.focus();
  }, [session.id, setActive]);

  const DND_MIME = 'application/x-spale-terminal';
  const isDragSource = draggingId === session.id;
  const dropActive = isDropTarget && !!draggingId && draggingId !== session.id;
  const draggedName = useTerminalStore(
    (s) => (draggingId ? s.sessions.find((x) => x.id === draggingId)?.name ?? '' : ''),
  );

  const handleHeaderDragStart = useCallback((e: React.DragEvent) => {
    e.dataTransfer.setData(DND_MIME, session.id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggingId(session.id);
  }, [session.id, setDraggingId]);

  const handleHeaderDragEnd = useCallback(() => {
    setDraggingId(null);
    setIsDropTarget(false);
    setDropAction(null);
  }, [setDraggingId]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (hasConversationDrag(e.dataTransfer)) {
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      setConversationDrop(true);
      return;
    }
    if (dragHasPaths(e.dataTransfer)) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      const count = countDraggedFiles(e.dataTransfer);
      setFileDrop((prev) => (prev === count ? prev : count));
      return;
    }
    if (isFloating || deckRef.current || !draggingId || draggingId === session.id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!isDropTarget) setIsDropTarget(true);
    const action = computeTerminalDropAction(e);
    setDropAction(action);
    if (action.kind === 'swap') {
      if (swapTimer.current === null) {
        swapTimer.current = window.setTimeout(() => {
          swapTimer.current = null;
          const dragged = useTerminalStore.getState().draggingId;
          if (!dragged || dragged === session.id) return;
          useDockStore.getState().dropTerminal(dragged, session.id, 'center');
          useTerminalStore.getState().setDraggingId(dragged);
          const end = () => { useTerminalStore.getState().setDraggingId(null); window.removeEventListener('dragend', end, true); window.removeEventListener('drop', end, true); window.removeEventListener('mouseup', end, true); };
          window.addEventListener('dragend', end, true);
          window.addEventListener('drop', end, true);
          window.addEventListener('mouseup', end, true);
        }, SWAP_DWELL_MS);
      }
    } else if (swapTimer.current !== null) {
      window.clearTimeout(swapTimer.current);
      swapTimer.current = null;
    }
  }, [isFloating, draggingId, session.id, isDropTarget]);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    if (swapTimer.current !== null) { window.clearTimeout(swapTimer.current); swapTimer.current = null; }
    setIsDropTarget(false);
    setDropAction(null);
    setFileDrop(null);
    setConversationDrop(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    if (hasConversationDrag(e.dataTransfer)) {
      e.preventDefault(); e.stopPropagation(); setConversationDrop(false);
      if (!e.nativeEvent.isTrusted) return;
      const source = takeConversationDrag(e.dataTransfer);
      if (!source) { flashStatus('Those messages are no longer available. Drag them again.'); return; }
      if (summaryRequest.current.busy) { flashStatus('The previous summary is still finishing. Try again when it finishes.'); return; }
      if (!summaryTargetIdentity()) { flashStatus('Open a running terminal before adding a summary.'); return; }
      const revision = summaryScope.current.revision;
      const run = ++summaryRun.current;
      setSummaryPending(true); flashStatus('Summarising messages. Your draft is kept.', true);
      void summaryRequest.current.run(source, {
        current: summaryTargetIdentity,
        summarize: input => window.spalestudio.summarizeTerminalContext(input),
        insert: insertSummaryDraft,
      }).then(result => {
        if (!summaryScope.current.alive || summaryScope.current.revision !== revision || summaryRun.current !== run) return;
        setSummaryPending(false);
        flashStatus(result === 'inserted' ? 'Summary added to your draft. Review before sending.'
          : result === 'stale' ? 'Summary discarded because the terminal changed.'
          : result === 'rejected' ? 'No usable summary was inserted. Your draft was kept.'
          : 'Could not get a summary. Your draft was kept.');
      });
      return;
    }
    if (dragHasPaths(e.dataTransfer)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      e.stopPropagation();
      setFileDrop(null);
      const identity = summaryTargetIdentity();
      const revision = summaryScope.current.revision;
      const trusted = e.nativeEvent.isTrusted;
      if (!identity) { flashStatus('Open a running terminal before adding a file path.'); return; }
      const current = () => summaryScope.current.revision === revision && summaryTargetIdentity() === identity;
      flashStatus('Reading dropped file paths...', true);
      void readDroppedPathsAsync(e.dataTransfer).then(paths => {
        if (!current()) return;
        if (!paths.length) {
          flashStatus('This drop has no local file path. Save the file on disk first.');
          return;
        }
        if (pasteOverSsh(session.id, paths, (remote) => { if (current()) pasteIntoTarget(session.id, remote, current); }, flashStatus)) return;
        const pathText = formatPathsForTerminal(paths);
        if(retainHeldTerminalInput(session.id,pathText))return;
        if (!(trusted && insertOperatorDraft.current?.(pathText))) pasteIntoTarget(session.id, pathText, current);
        flashStatus(paths.length === 1
          ? 'Path pasted — press Enter to send'
          : `${paths.length} paths pasted — press Enter to send`);
      }).catch(error => {
        if (current()) flashStatus(error instanceof Error ? error.message : 'Could not read the dropped file paths. Try again.');
      });
      return;
    }
    if (isFloating) return;
    const draggedId = e.dataTransfer.getData(DND_MIME) || draggingId;
    const action = computeTerminalDropAction(e);
    setIsDropTarget(false);
    setDropAction(null);
    if (!draggedId || draggedId === session.id) return;
    e.preventDefault();

    if (action.kind === 'grid' || action.kind === 'swap') {
      if (swapTimer.current !== null) { window.clearTimeout(swapTimer.current); swapTimer.current = null; }
      useDockStore.getState().dropTerminal(draggedId, session.id, action.kind === 'swap' ? 'center' : action.zone, action.kind === 'swap' ? false : action.span);
      return;
    }
    if (action.kind === 'context') {
      flashStatus('Bringing your prompts over…', true);
      transferContext(draggedId, session.id).then((r) => {
        flashStatus(r.ok
          ? 'Pasted — press Enter to send'
          : 'Nothing was typed in that terminal to bring over');
      });
      return;
    }
    flashStatus('Summarising that session…', true);
    transferSummary(draggedId, session.id).then((r) => {
      if (r.ok) {
        flashStatus(r.mode === 'summary'
          ? 'Summary pasted — press Enter to send'
          : 'Hand-off prompt pasted — press Enter to send');
      } else {
        flashStatus(r.detail ? `Could not summarise that session: ${r.detail}` : 'Could not summarise that session');
      }
    });
  }, [isFloating, draggingId, session.id, flashStatus, summaryTargetIdentity, operatorDraft, insertSummaryDraft]);

  return (
    <div
      className={`terminal-panel ${isFocused ? 'focused' : ''} ${coversBox ? 'fullscreen' : ''}${dropActive || fileDrop !== null || conversationDrop ? ' drop-target' : ''}${isDragSource ? ' drag-source' : ''}${embedded ? ' terminal-panel--embedded' : ''}`}
      data-session-id={session.id}
      onClick={() => setActive(session.id)}
      onFocusCapture={guiMode ? () => setActive(session.id) : undefined}
      onContextMenu={guiMode ? undefined : handleContextMenu}
      onDragOver={guiMode ? undefined : handleDragOver}
      onDragLeave={guiMode ? undefined : handleDragLeave}
      onDrop={guiMode ? (event) => { event.preventDefault(); event.stopPropagation(); } : handleDrop}
    >
      {dropActive && dropAction?.kind === 'grid' && (
        <div
          className={`terminal-drop-indicator terminal-drop-indicator--${dropAction.zone}${dropAction.span ? ' terminal-drop-indicator--span' : ''}`}
          aria-hidden="true"
        />
      )}
      {dropActive && dropAction?.kind === 'swap' && (
        <div className="terminal-swap-indicator" aria-hidden="true">
          <span>Swap places{draggedName ? ` with ${draggedName}` : ''}</span>
        </div>
      )}
      {dropActive && dropAction && dropAction.kind !== 'grid' && dropAction.kind !== 'swap' && (
        <div className="terminal-ctx-drop" aria-hidden="true">
          <div className={`terminal-ctx-drop-half${dropAction.kind === 'context' ? ' active' : ''}`}>
            <span className="terminal-ctx-drop-label">Bring my prompts</span>
            <span className="terminal-ctx-drop-sub">
              {draggedName ? `what I typed in ${draggedName}` : 'what I typed there'}
            </span>
          </div>
          <div className={`terminal-ctx-drop-half${dropAction.kind === 'summary' ? ' active' : ''}`}>
            <span className="terminal-ctx-drop-label">Hand over the conversation</span>
            <span className="terminal-ctx-drop-sub">
              {draggedName ? `summarise all of ${draggedName}` : 'summarise the whole session'}
            </span>
          </div>
        </div>
      )}
      {conversationDrop && <div className="terminal-file-drop" aria-hidden="true">
        <span className="terminal-ctx-drop-label">Drop to summarize these messages</span>
        <span className="terminal-ctx-drop-sub">The summary is added to your draft for review</span>
      </div>}
      {fileDrop !== null && (
        <div className="terminal-file-drop" aria-hidden="true">
          <span className="terminal-ctx-drop-label">
            {fileDrop > 1 ? `Drop ${fileDrop} files` : fileDrop === 1 ? 'Drop the file' : 'Drop here'}
          </span>
          <span className="terminal-ctx-drop-sub">
            {fileDrop > 1
              ? 'their paths are pasted here — not sent'
              : 'the path is pasted here — not sent'}
          </span>
        </div>
      )}
      {insertHeld && (
        <div className="terminal-insert-held" role="status" aria-live="polite">
          Held for a reviewed paste — your typing is kept in the local draft.
        </div>
      )}
      {transferStatus && (
        <div className="terminal-transfer-status" role="status" aria-live="polite">
          {transferStatus}
          {summaryPending && <button type="button" aria-label="Cancel conversation summary" onClick={event => {
            event.stopPropagation(); summaryRequest.current.cancel(); summaryRun.current++;
            setSummaryPending(false); flashStatus('Summary cancelled. Your draft was kept.');
          }}>Cancel</button>}
        </div>
      )}
      {!embedded && (
        <TerminalHeader
          session={liveSession}
          isFocused={isFocused}
          isFullscreen={isFullscreen}
          onClose={onFloatingClose || (() => removeSession(session.id))}
          onMinimize={onFloatingMinimize || (() => minimizeSession(session.id))}
          onToggleFullscreen={onFloatingMaximize || (() => toggleTerminalFullscreen(session.id))}
          onSearchToggle={() => { if (guiMode) setChatView(false); setShowSearch(!showSearch); }}
          onToggleAutoAccept={handleToggleAutoMode}
          chatView={guiMode}
          onChatViewChange={chatAvailable ? setChatView : undefined}
          onChatTabs={chatAvailable && !isFloating && !liveSession.background ? () => { if (hasChatTabs()) addToChatTabs(session.id); else showAllAsChatTabs(session.id); } : undefined}
          onAllTerminals={chatAvailable && !isFloating && !liveSession.background ? () => { allToTerminals(); } : undefined}
          chatTabsOpen={chatTabsOpen}
          onDetach={onDetach}
          isFloating={isFloating}
          alwaysOnTop={alwaysOnTop}
          onTogglePin={onTogglePin}
          onDockBack={onDockBack}
          isRenaming={renaming}
          renameValue={renameValue}
          onStartRename={startRename}
          onRenameChange={setRenameValue}
          onRenameSubmit={commitRename}
          onRenameCancel={cancelRename}
          onHeaderDragStart={isFloating ? undefined : handleHeaderDragStart}
          onHeaderDragEnd={isFloating ? undefined : handleHeaderDragEnd}
        />
      )}

      <div className="ssmn-tile-band">
        <TileMemoryNote sessionId={session.id} cwd={liveSession.cwd} cliId={liveSession.cliId} name={liveSession.name} />
      </div>
      {((historyBusy && initialHistoryNotice.current.show) || startupBusy || liveSession.launchState === 'queued') && <div className={`terminal-loading-status ${historyBusy && initialHistoryNotice.current.show ? 'terminal-history-bar' : 'terminal-startup-status'}`} role="status" aria-live="polite" style={{ top: embedded ? 8 : 46 }}>
        <span className="terminal-loading-spinner" aria-hidden="true" />
        <span>{liveSession.launchState === 'queued' ? 'Queued · waiting for memory' : historyBusy && initialHistoryNotice.current.show ? 'Restoring terminal history...' : liveSession.restoringConversation ? `Restoring ${getAgentCli(liveSession.cliId)?.name || 'agent'} conversation...` : `Starting ${getAgentCli(liveSession.cliId)?.name || 'agent'}...`}</span>
        {requestedHistoryAbort.current && <button type="button" onClick={() => {
          historyFailureAt.current = Date.now(); requestedHistoryAbort.current?.abort();
        }}>Cancel</button>}
      </div>}
      {import.meta.env.DEV && debugSnapshot !== null && <div className="terminal-debug-panel" role="region" aria-label="Terminal diagnostics">
        <button type="button" onClick={() => void readDebug()}>Refresh diagnostics</button>
        <button type="button" onClick={() => {
          setDebugSnapshot(null);
          if (import.meta.env.DEV) void window.spalestudio.terminalDebug({ enabled: false }).catch(() => {});
        }}>Close diagnostics</button>
        <pre>{JSON.stringify(debugSnapshot, null, 2)}</pre>
      </div>}
      {shellSummaryDraft.current.text && <div className="terminal-summary-draft" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
        <label>Summary draft
          <textarea aria-label="Conversation summary draft" value={shellSummaryDraft.current.text}
            onChange={event => {
              if (new TextEncoder().encode(event.target.value).length <= 15 * 1024) {
                shellSummaryDraft.current.text = event.target.value; renderOperatorDraft();
              }
            }} />
        </label>
        <div className="terminal-summary-draft-actions">
          <button type="button" onClick={() => {
            const draft = shellSummaryDraft.current;
            if(terminalInsertHeld(session.id)){flashStatus('The reviewed paste is finishing. Your local draft was kept.');return;}
            if (!summaryTargetIdentity() || draft.identity !== summaryTargetIdentity()) {
              flashStatus('The terminal changed. Your summary draft was kept.'); return;
            }
            pasteIntoTarget(session.id, draft.text); draft.text = ''; renderOperatorDraft();
            flashStatus('Pasted. Press Enter in the terminal to send.');
          }}>Paste into terminal</button>
          <button type="button" onClick={() => { shellSummaryDraft.current.text = ''; renderOperatorDraft(); }}>Discard draft</button>
        </div>
      </div>}
      <div className={`terminal-body${operatorEnabled ? ' has-swarm-operator' : ''}`} onClick={guiMode ? undefined : handleBodyClick}>
        {showSearch && (
          <div className="terminal-search" role="search" aria-label="Terminal search"
            onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
            <input
              ref={searchInputRef}
              className="terminal-search-input"
              aria-label="Search terminal output"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search..."
              autoFocus
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') {
                  e.preventDefault(); closeSearch();
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  setSearchFound((e.shiftKey ? searchAddonRef.current?.findPrevious(searchQuery, terminalSearchOptions)
                    : searchAddonRef.current?.findNext(searchQuery, terminalSearchOptions)) ?? false);
                }
              }}
            />
            {searchQuery && <span role="status" className="terminal-search-status">
              {searchFound === false ? 'No matches in loaded output' : searchResults.resultCount > 0
                ? `${searchResults.resultIndex + 1} / ${searchResults.resultCount}${searchResults.resultCount >= 1000 ? '+' : ''}`
                : searchFound ? 'Match in loaded output' : 'Searching...'}
            </span>}
            <button type="button" className="btn-icon" aria-label="Previous match" title="Previous match (Shift+Enter)"
              onClick={() => { setSearchFound(searchAddonRef.current?.findPrevious(searchQuery, terminalSearchOptions) ?? false); searchInputRef.current?.focus(); }}>{'\u2191'}</button>
            <button type="button" className="btn-icon" aria-label="Next match" title="Next match (Enter)"
              onClick={() => { setSearchFound(searchAddonRef.current?.findNext(searchQuery, terminalSearchOptions) ?? false); searchInputRef.current?.focus(); }}>{'\u2193'}</button>
            <button type="button"
              className="btn-icon"
              onClick={closeSearch}
              aria-label="Close search"
              style={{ width: 24, height: 24 }}
            >
              &times;
            </button>
          </div>
        )}
        <div ref={containerRef} className={`terminal-xterm-host${guiMode ? ' terminal-xterm-host--parked' : ''}`} style={{ filter: presentation.filter }}
          aria-hidden={guiMode || undefined} {...(guiMode ? { inert: '' } as object : {})} />
        {guiMounted && <div className={`terminal-gui-layer${guiLeaving ? ' is-leaving' : ''}`} hidden={!guiShown}>
          <React.Suspense fallback={null}>
            <TileChat key={session.id} session={liveSession} visible={panelVisible && guiShown} asking={asking}
              onSend={sendChat} onInterrupt={interruptChat} onShowTerminal={() => setChatView(false)}
              onSwitchCli={isFloating || swarmAgentForSession(session.id)?.agent || (liveSession.type !== 'agent' && !(remoteCli && liveSession.ssh?.computer)) ? undefined : (choice) => { void switchCli(choice); }} />
          </React.Suspense>
        </div>}
        {visible && !guiShown && !embedded && <TerminalBrowserAsk sessionId={session.id} who={liveSession.name || 'The agent'} />}
        {embedded && !deck && chatAvailable && panelVisible && <AgentViewSwitch chat={guiMode} onChange={setChatView} floating />}
        <div className="terminal-jump-wrap">
          <button type="button" className="terminal-jump" data-visible={jumpToLatest || undefined}
            disabled={!jumpToLatest} tabIndex={jumpToLatest ? 0 : -1} aria-hidden={!jumpToLatest}
            title="Scroll to the newest output" onClick={showLatestOutput}>
            <ArrowDown size={13} aria-hidden="true" /><span>Jump to latest</span>
          </button>
        </div>
        {recallView && !guiMode && <div className="terminal-recall" data-terminal-recall aria-live="polite"
          style={{ top: recallView.top, left: recallView.left, width: recallView.width, lineHeight: `${recallView.rowHeight}px`,
            fontFamily: settings.terminal.fontFamily, fontSize: settings.terminal.fontSize,
            background: recallView.background, color: recallView.foreground }}>
          {/* Rows after the first start under the text, as the CLI's own do: what is left of them is covered too. */}
          <span className="terminal-recall-gutter" aria-hidden="true"
            style={{ left: -recallView.gutter, width: recallView.gutter, top: recallView.rowHeight, background: recallView.background }} />
          <div className="terminal-recall-body" style={{ minHeight: recallView.rows * recallView.rowHeight,
            maxHeight: Math.max(recallView.rows, 10) * recallView.rowHeight }}>
            <span className="terminal-recall-text">{recallView.text}</span>
            <span className="terminal-recall-caret" aria-hidden="true" style={{ background: recallView.foreground }} />
          </div>
        </div>}
        {operatorEnabled && <div className="terminal-operator-draft" style={{ fontFamily: settings.terminal.fontFamily, fontSize: settings.terminal.fontSize }}>
          {(() => {
            const shown = draftDisplay(operatorDraft.text, operatorDraft.cursor);
            return <div className="terminal-operator-line" aria-label="Operator message"><span className="terminal-operator-label">{'Operator \u203a '}</span>{shown.text.slice(0, shown.cursor)}<span className="terminal-operator-caret">{shown.text.slice(shown.cursor) || ' '}</span>{!shown.text && <span className="terminal-operator-placeholder">Type a message...</span>}</div>;
          })()}
          <div role="status" aria-atomic="true" className="terminal-operator-status" title={operatorDraft.status || undefined}
            data-delivery-state={!operatorDraft.status ? undefined : operatorDraft.sending ? (operatorDraft.status.startsWith('Queued') ? 'queued' : 'sending')
              : operatorDraft.status === 'Sent as Operator.' ? 'delivered' : operatorDraft.status.startsWith('Held:') ? 'held' : undefined}>
            {!operatorDraft.status ? null : operatorDraft.status === 'Sent as Operator.'
              ? <><Check size={12} aria-hidden="true" style={{ verticalAlign: 'text-bottom', marginRight: 4 }} />Delivered to terminal.</>
              : operatorDraft.status}
          </div>
          {operatorContext && reconnectArchive && <SwarmConversationRecovery context={operatorContext} expectedArchiveId={reconnectArchive} archiveCwd={session.cwd} onConnected={renderOperatorDraft} />}
        </div>}
      </div>


      {ctxMenu && (
        <ContextMenu x={ctxMenu.x} y={ctxMenu.y} items={ctxMenuItems} onClose={() => {
          setCtxMenu(null);
          requestAnimationFrame(() => {
            if (searchInputRef.current) searchInputRef.current.focus();
            else if (shouldStealFocus(containerRef.current)) termRef.current?.focus();
          });
        }} />
      )}
    </div>
  );
};

class TerminalViewBoundary extends React.Component<{ children: React.ReactNode; onHistoryState?: TerminalPanelProps['onHistoryState'] }, { failed: boolean; generation: number }> {
  state = { failed: false, generation: 0 };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { terminalFault('renderer-error'); this.props.onHistoryState?.('failed'); }
  render() {
    if (this.state.failed) return <div className="terminal-view-failure" role="alert">
      <p>The terminal view could not be displayed. You can reconnect to the same session.</p>
      <button type="button" className="btn btn-secondary" onClick={() => this.setState(state => ({ failed: false, generation: state.generation + 1 }))}>Reconnect terminal view</button>
    </div>;
    return <React.Fragment key={this.state.generation}>{this.props.children}</React.Fragment>;
  }
}
export const TerminalPanel: React.FC<TerminalPanelProps> = props => {
  const detached = useFloatingStore(state => Object.values(state.floatingPanels).some(panel =>
    (panel.component === 'terminal' || panel.component === 'agent') &&
    (panel.config?.sessionId ?? panel.config?.session?.id) === props.session.id));
  const amongChatTabs = useTerminalStore(state => state.sessions.some(s => s.id === props.session.id && s.chatDeck !== undefined));
  if (detached && !props.isFloating) return null;
  if (amongChatTabs && !props.deck && !props.embedded && !props.isFloating) return null;
  return <TerminalViewBoundary key={props.session.id} onHistoryState={props.onHistoryState}><TerminalPanelContent {...props} /></TerminalViewBoundary>;
};
