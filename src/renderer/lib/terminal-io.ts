import type { TerminalArchivePosition } from '../../shared/resource-types';
import { stringBytes } from './byte-budget';
import type { Terminal } from '@xterm/xterm';
import { showTerminalTail, terminalAtTail } from './terminal-tail';
import { stripAnsi } from '../../shared/agent-clis';
import { createTerminalStartupSync } from './terminal-startup-sync';
import { terminalStartupSettled } from './terminal-startup';


interface SessionIO {
  sink: Terminal | null;
  wasAttached?: boolean;
  startupPresented?: boolean;
  startupListeners?: Set<() => void>;
  startupTracking?: { cliId?: string };
  viewport?: TerminalViewport;
  pending: Array<{ data: string; position?: TerminalArchivePosition }>;
  applied?: TerminalArchivePosition;
  archiveId?: string;
  archiveGeneration: number;
  coveredSeq?: number;
  pendingBytes: number;
  pendingTruncated?: boolean;
  epoch: number;
  tail: string;
  lastOutputAt?: number;
  mouseEncoding?: number;
  modeCarry?: string;
}

const MOUSE_ENCODINGS = new Set([1005, 1006, 1015, 1016]);
function noteMouseEncoding(io: SessionIO, data: string): void {
  if (!io.modeCarry && !data.includes('\x1b[?') && !data.includes('\x1bc')) return;
  const text = (io.modeCarry ?? '') + data;
  io.modeCarry = undefined;
  const sequence = /\x1b(?:\[\?([\d;]*)([hl])|c)/g;
  for (let m = sequence.exec(text); m; m = sequence.exec(text)) {
    if (m[0] === '\x1bc') { io.mouseEncoding = undefined; continue; }
    for (const part of m[1].split(';')) {
      const mode = Number(part);
      if (!MOUSE_ENCODINGS.has(mode)) continue;
      if (m[2] === 'h') io.mouseEncoding = mode;
      else if (io.mouseEncoding === mode) io.mouseEncoding = undefined;
    }
  }
  const cut = text.lastIndexOf('\x1b');
  if (cut >= 0 && text.length - cut <= 32 && /^\x1b(\[\??[\d;]*)?$/.test(text.slice(cut))) io.modeCarry = text.slice(cut);
}

const TAIL_CHARS = 6000;

const MAX_PENDING_BYTES = 8 * 1024 * 1024;

const sessions = new Map<string, SessionIO>();
let nextArchiveGeneration = 0;
let unsubscribe: (() => void) | null = null;
const startupHot = import.meta.hot;
const priorStartupScope = startupHot?.data?.terminalStartupScope;
const startupSync = createTerminalStartupSync({
  isPresented: terminalStartupPresented,
  presented: id => settleTerminalStartup(id, undefined, false),
}, { scope: typeof priorStartupScope === 'string' ? priorStartupScope : undefined });
if (startupHot) startupHot.dispose(() => {
  startupHot.data.terminalStartupScope = startupSync.scope();
  startupSync.dispose();
});

function ioFor(id: string): SessionIO {
  let io = sessions.get(id);
  if (!io) {
    io = { sink: null, pending: [], pendingBytes: 0, epoch: 0, tail: '', archiveGeneration: ++nextArchiveGeneration };
    sessions.set(id, io);
  }
  return io;
}

function validArchivePosition(value: TerminalArchivePosition | undefined): value is TerminalArchivePosition {
  return typeof value?.archiveId === 'string' && value.archiveId.length > 0
    && Number.isSafeInteger(value.seq) && value.seq > 0
    && Number.isSafeInteger(value.cursor) && value.cursor > 0;
}

function bindArchive(io: SessionIO, archiveId: string): void {
  if (io.archiveId === archiveId) return;
  const previous = io.archiveId ?? io.applied?.archiveId;
  if (previous && previous !== archiveId) {
    io.archiveGeneration = ++nextArchiveGeneration;
    io.tail = '';
    io.lastOutputAt = undefined;
    io.coveredSeq = undefined;
  }
  if (io.applied?.archiveId !== archiveId) io.applied = undefined;
  io.archiveId = archiveId;
}
export function terminalArchiveGeneration(sessionId: string): number | undefined {
  return sessions.get(sessionId)?.archiveGeneration;
}
export function terminalArchiveGenerationIsCurrent(sessionId: string, generation: number | undefined): boolean {
  return generation !== undefined && sessions.get(sessionId)?.archiveGeneration === generation;
}
export function rebindTerminalArchive(id: string, archiveId: string): void {
  const io = ioFor(id);
  bindArchive(io, archiveId);
  io.startupTracking = undefined;
  markTerminalStartupPresented(id);
}

const outputTaps = new Map<string, Set<(data: string) => void>>();
export function tapTerminalOutput(sessionId: string, tap: (data: string) => void): () => void {
  ensureSubscribed();
  const taps = outputTaps.get(sessionId) ?? new Set();
  taps.add(tap);
  outputTaps.set(sessionId, taps);
  return () => { taps.delete(tap); if (!taps.size && outputTaps.get(sessionId) === taps) outputTaps.delete(sessionId); };
}
export function recentRawOutput(sessionId: string): string { return sessions.get(sessionId)?.tail ?? ''; }

function ensureSubscribed(): void {
  if (unsubscribe || typeof window === 'undefined' || !window.spalestudio) return;
  unsubscribe = window.spalestudio.onTerminalData((id: string, data: string, metadata?: TerminalArchivePosition) => {
    const position = validArchivePosition(metadata) ? metadata : undefined;
    const io = sessions.get(id);
    if (!io) return;
    if (position) bindArchive(io, position.archiveId);
    io.tail = (io.tail + data).slice(-TAIL_CHARS);
    noteMouseEncoding(io, data);
    if (position && io.applied?.archiveId === position.archiveId && io.coveredSeq && position.seq <= io.coveredSeq) { inspectTerminalStartup(id, io); return; }
    outputTaps.get(id)?.forEach((tap) => tap(data));
    if (data.length > 2) io.lastOutputAt = Date.now();
    if (io.sink) {
      writeChunk(io, io.sink, data, position);
      inspectTerminalStartup(id, io);
      return;
    }
    io.pending.push({ data, position });
    io.pendingBytes += stringBytes(data);
    while (io.pendingBytes > MAX_PENDING_BYTES && io.pending.length > 1) {
      io.pendingBytes -= stringBytes(io.pending.shift()!.data);
      io.pendingTruncated = true;
    }
    inspectTerminalStartup(id, io);
  });
}

export function releaseTerminalView(sessionId: string, term: Terminal, epoch: number): void {
  viewportGuards.get(term)?.dispose();
  cancelTerminalViewportRepair(term);
  const io = sessions.get(sessionId);
  if (!io || io.epoch !== epoch) return;
  io.epoch += 1;
  if (io.sink === term) io.sink = null;
}

function inspectTerminalStartup(sessionId: string, io: SessionIO): void {
  if (io.startupTracking && !io.startupPresented && terminalStartupSettled(io.tail, io.startupTracking.cliId)) {
    markTerminalStartupPresented(sessionId);
  }
}
export function trackTerminalStartup(sessionId: string, cliId?: string): void {
  const io = sessions.get(sessionId);
  if (!io) return;
  io.startupTracking = { cliId };
  inspectTerminalStartup(sessionId, io);
}
export function terminalWasAttached(sessionId: string): boolean { return sessions.get(sessionId)?.wasAttached === true; }
export function terminalStartupPresented(sessionId: string): boolean { return sessions.get(sessionId)?.startupPresented === true; }
function settleTerminalStartup(sessionId: string, epoch: number | undefined, publish: boolean): void {
  const io = sessions.get(sessionId);
  if (!io || io.startupPresented || (epoch !== undefined && io.epoch !== epoch)) return;
  io.startupPresented = true;
  if (publish) startupSync.announce(sessionId);
  for (const listener of io.startupListeners ?? []) {
    io.startupListeners?.delete(listener);
    listener();
  }
}
export function markTerminalStartupPresented(sessionId: string, epoch?: number): void {
  settleTerminalStartup(sessionId, epoch, true);
}
export function onTerminalStartupPresented(sessionId: string, callback: () => void): () => void {
  const io = sessions.get(sessionId);
  if (!io) return () => {};
  if (io.startupPresented) { callback(); return () => {}; }
  const listeners = io.startupListeners ??= new Set();
  listeners.add(callback);
  startupSync.request(sessionId);
  return () => { listeners.delete(callback); };
}
export const terminalStartupScope = (): string | undefined => startupSync.scope();
export const adoptTerminalStartupScope = (scope: unknown): void => startupSync.adoptScope(scope);

export interface TerminalViewport {
  following: boolean;
  distance: number;
  cols: number;
  lines: string[];
}
export function captureTerminalViewport(term: Terminal): TerminalViewport {
  const buffer = term.buffer.active;
  return {
    following: terminalAtTail(term),
    distance: buffer.baseY - buffer.viewportY,
    cols: term.cols,
    lines: Array.from({ length: Math.min(3, buffer.length - buffer.viewportY) }, (_, index) =>
      buffer.getLine(buffer.viewportY + index)?.translateToString(true) ?? ''),
  };
}
export function restoreTerminalViewport(term: Terminal, viewport: TerminalViewport, locateText = false): void {
  cancelTerminalViewportRepair(term);
  applyTerminalViewport(term, viewport, locateText);
}
function applyTerminalViewport(term: Terminal, viewport: TerminalViewport, locateText = false): void {
  if (viewport.following) { showTerminalTail(term); return; }
  const buffer = term.buffer.active;
  let line = Math.max(0, buffer.baseY - viewport.distance);
  const expected = line;
  if (locateText && viewport.cols === term.cols && viewport.lines.some(text => text.length > 0)) {
    let nearest = Infinity;
    for (let index = 0; index <= buffer.baseY; index++) {
      if (viewport.lines.every((text, offset) => buffer.getLine(index + offset)?.translateToString(true) === text)
        && Math.abs(index - expected) < nearest) {
        nearest = Math.abs(index - expected); line = index;
      }
    }
  }
  term.scrollToLine(line);
}
type TerminalCore = { viewport?: { _currentRowHeight?: number; _ignoreNextScrollEvent?: boolean }; buffer?: { ydisp: number; ybase: number } };
const terminalCore = (term: Terminal): TerminalCore | undefined => (term as unknown as { _core?: TerminalCore })._core;
// A reset leaves xterm without a row height until its next frame. A scroll in that gap is divided by zero:
// the first shown line becomes NaN, every later draw throws, and the view stays frozen.
export function holdUnmeasuredScroll(term: Terminal, host: HTMLElement): () => void {
  const hold = (event: Event) => {
    if (!(event.target instanceof Element) || (event.type === 'scroll' && !event.target.classList.contains('xterm-viewport'))) return;
    healTerminalViewport(term);
    const viewport = terminalCore(term)?.viewport;
    if (viewport?._currentRowHeight === 0 && !(event.type === 'scroll' && viewport._ignoreNextScrollEvent)) event.stopImmediatePropagation();
  };
  for (const type of ['scroll', 'wheel']) host.addEventListener(type, hold, true);
  return () => { for (const type of ['scroll', 'wheel']) host.removeEventListener(type, hold, true); };
}
export function healTerminalViewport(term: Terminal): void {
  const buffer = terminalCore(term)?.buffer;
  if (!buffer || Number.isFinite(buffer.ydisp)) return;
  buffer.ydisp = buffer.ybase;
  term.refresh(0, term.rows - 1);
}
const viewportGuards = new WeakMap<Terminal, { interaction: number; settled: () => void; dispose: () => void }>();
export const terminalViewportInteraction = (term: Terminal): number => viewportGuards.get(term)?.interaction ?? 0;
export function guardTerminalViewport(term: Terminal, host: HTMLElement): () => void {
  let width = host.clientWidth, height = host.clientHeight;
  let hidden = false;
  let gesture = false;
  let held = false;
  let frame = 0;
  const view = host.ownerDocument.defaultView!;
  const onIntent = () => {
    guard.interaction++;
    gesture = true;
    if (frame) view.cancelAnimationFrame(frame);
    frame = view.requestAnimationFrame(() => { frame = view.requestAnimationFrame(() => { gesture = false; frame = 0; }); });
  };
  const onPress = () => { held = true; onIntent(); };
  const onRelease = () => { if (held) { held = false; onIntent(); } };
  let before: { type: string; line: number; following: boolean } | null = null;
  const onScroll = (event: Event) => {
    if (!(event.target instanceof Element) || !event.target.classList.contains('xterm-viewport')) return;
    if (!gesture && !held && (hidden || width !== host.clientWidth || height !== host.clientHeight || viewportRepairs.has(term))) { event.stopImmediatePropagation(); return; }
    const buffer = term.buffer.active;
    before = { type: buffer.type, line: buffer.viewportY, following: terminalAtTail(term) };
  };
  const onScrolled = () => {
    const was = before;
    before = null;
    if (!was || gesture || held) return;
    const buffer = term.buffer.active;
    if (buffer.type !== was.type || buffer.viewportY === was.line) return;
    if (was.following) showTerminalTail(term);
    else term.scrollToLine(was.line);
  };
  const xtermViewport = term.element?.querySelector('.xterm-viewport');
  const observer = new ResizeObserver(() => {
    if (host.clientWidth <= 0 || host.clientHeight <= 0) { hidden = true; return; }
    preserveTerminalViewport(term, () => {}, true);
  });
  observer.observe(host);
  const releaseHold = holdUnmeasuredScroll(term, host);
  host.addEventListener('scroll', onScroll, true);
  xtermViewport?.addEventListener('scroll', onScrolled);
  for (const type of ['wheel', 'keydown']) host.addEventListener(type, onIntent, true);
  for (const type of ['pointerdown', 'touchstart']) host.addEventListener(type, onPress, true);
  for (const type of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) view.addEventListener(type, onRelease, true);
  const guard = {
    interaction: 0,
    settled: () => { width = host.clientWidth; height = host.clientHeight; hidden = width <= 0 || height <= 0; },
    dispose: () => {
      observer.disconnect();
      if (frame) view.cancelAnimationFrame(frame);
      releaseHold();
      host.removeEventListener('scroll', onScroll, true);
      xtermViewport?.removeEventListener('scroll', onScrolled);
      for (const type of ['wheel', 'keydown']) host.removeEventListener(type, onIntent, true);
      for (const type of ['pointerdown', 'touchstart']) host.removeEventListener(type, onPress, true);
      for (const type of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) view.removeEventListener(type, onRelease, true);
      viewportGuards.delete(term);
      cancelTerminalViewportRepair(term);
    },
  };
  viewportGuards.set(term, guard);
  return guard.dispose;
}
function cancelTerminalViewportRepair(term: Terminal): void { viewportRepairs.get(term)?.dispose(); }
const viewportRepairs = new WeakMap<Terminal, { restore: () => void; dispose: () => void }>();
export function preserveTerminalViewport(term: Terminal, change: () => void, settleLayout = false): void {
  const previous = viewportRepairs.get(term);
  previous?.restore();
  previous?.dispose();
  healTerminalViewport(term);
  const viewport = captureTerminalViewport(term);
  const buffer = term.buffer.active;
  const marker = !viewport.following && buffer.type === 'normal'
    ? term.registerMarker(buffer.viewportY - buffer.baseY - buffer.cursorY) : undefined;
  const restore = () => {
    if (term.buffer.active.type !== buffer.type) return;
    if (marker && !marker.isDisposed) term.scrollToLine(marker.line);
    else applyTerminalViewport(term, viewport);
    if (settleLayout) {
      const element = term.element?.querySelector<HTMLElement>('.xterm-viewport');
      const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
      const rowHeight = screen ? screen.getBoundingClientRect().height / term.rows : 0;
      if (element && rowHeight > 0) element.scrollTop = term.buffer.active.viewportY * rowHeight;
    }
  };
  const host = term.element;
  const view = host?.ownerDocument.defaultView;
  let frame = 0;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (frame) view?.cancelAnimationFrame(frame);
    marker?.dispose();
    viewportGuards.get(term)?.settled();
    for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) host?.removeEventListener(type, dispose, true);
    if (viewportRepairs.get(term)?.dispose === dispose) viewportRepairs.delete(term);
  };
  try {
    change();
    restore();
    if (!settleLayout || !host || !view) { dispose(); return; }
    viewportRepairs.set(term, { restore, dispose });
    for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) host.addEventListener(type, dispose, true);
    const settle = (remaining: number) => {
      if (disposed) return;
      if (!host.isConnected) { dispose(); return; }
      restore();
      if (remaining) frame = view.requestAnimationFrame(() => settle(remaining - 1));
      else dispose();
    };
    frame = view.requestAnimationFrame(() => settle(1));
  } catch (error) { dispose(); throw error; }
}
export function rememberTerminalViewport(sessionId: string, term: Terminal, epoch: number): void {
  const io = sessions.get(sessionId);
  if (io?.epoch === epoch) io.viewport = captureTerminalViewport(term);
}
export function retainedTerminalViewport(sessionId: string): TerminalViewport | undefined {
  return sessions.get(sessionId)?.viewport;
}

export function beginTerminalIO(sessionId: string): number {
  ensureSubscribed();
  const io = ioFor(sessionId);
  io.epoch += 1;
  return io.epoch;
}

export function attachTerminalSink(sessionId: string, term: Terminal, epoch: number): void {
  ensureSubscribed();
  const io = ioFor(sessionId);
  if (epoch !== io.epoch) return;
  io.sink = term;
  io.wasAttached = true;
  if (io.mouseEncoding) term.write(`\x1b[?${io.mouseEncoding}h`);
  if (io.pending.length) {
    for (const chunk of io.pending) {
      if (chunk.position && io.applied?.archiveId === chunk.position.archiveId && io.coveredSeq && chunk.position.seq <= io.coveredSeq) continue;
      writeChunk(io, term, chunk.data, chunk.position);
    }
    io.pending.length = 0;
    io.pendingBytes = 0;
  }
}

export function detachTerminalSink(sessionId: string, term: Terminal): void {
  cancelTerminalViewportRepair(term);
  const io = sessions.get(sessionId);
  if (io && io.sink === term) io.sink = null;
}

export function endTerminalIO(sessionId: string): void {
  sessions.get(sessionId)?.startupListeners?.clear();
  sessions.delete(sessionId);
}

export function supersedeQueuedOutput(sessionId: string): void {
  const io = sessions.get(sessionId);
  if (!io) return;
  io.pending.length = 0;
  io.pendingBytes = 0;
  io.pendingTruncated = false;
}

export function terminalArchiveId(sessionId: string): string | undefined {
  const io = sessions.get(sessionId); return io?.archiveId ?? io?.applied?.archiveId;
}
export function terminalReplayRequired(sessionId: string): boolean { return sessions.get(sessionId)?.pendingTruncated === true; }

export function pendingBytesFor(sessionId: string): number {
  return sessions.get(sessionId)?.pendingBytes ?? 0;
}

export function recentOutput(sessionId: string): string {
  const raw = sessions.get(sessionId)?.tail ?? '';
  return raw ? stripAnsi(raw) : '';
}

export function recentOutputAt(sessionId: string): number | undefined {
  return sessions.get(sessionId)?.lastOutputAt;
}

export function terminalIOResources(): Array<{ id: string; bytes: number; mounted: boolean }> {
  return [...sessions].map(([id, io]) => ({ id, bytes: io.pendingBytes + stringBytes(io.tail), mounted: !!io.sink }));
}

function writeChunk(io: SessionIO, term: Terminal, data: string, position?: TerminalArchivePosition): void {
  const generation = io.archiveGeneration;
  term.write(data, () => {
    if (io.archiveGeneration !== generation || !validArchivePosition(position)
      || io.archiveId !== position.archiveId) return;
    if (!validArchivePosition(io.applied) || io.applied.archiveId !== position.archiveId || position.seq >= io.applied.seq) io.applied = position;
  });
}
export function freezeTerminalIO(sessionId: string, term: Terminal, allowDetached = false): number {
  cancelTerminalViewportRepair(term);
  const io = sessions.get(sessionId);
  if (!io || (io.sink !== term && !(allowDetached && io.sink === null))) throw new Error('Terminal output ownership changed');
  io.sink = null;
  return io.epoch;
}
export function appliedTerminalPosition(sessionId: string): TerminalArchivePosition | undefined {
  const position = sessions.get(sessionId)?.applied;
  return validArchivePosition(position) ? position : undefined;
}
export function terminalIOEpochIsCurrent(sessionId: string, epoch: number): boolean {
  return sessions.get(sessionId)?.epoch === epoch;
}
export function coverTerminalArchive(sessionId: string, position: TerminalArchivePosition): void {
  if (!validArchivePosition(position)) throw new Error('Invalid terminal archive acknowledgement');
  const io = sessions.get(sessionId);
  if (!io) return;
  if (io.archiveId && io.archiveId !== position.archiveId) throw new DOMException('Terminal archive generation changed', 'AbortError');
  bindArchive(io, position.archiveId);
  io.pendingTruncated = false;
  io.coveredSeq = position.seq;
  io.applied = position;
}
