import { Terminal } from '@xterm/xterm';
import { SerializeAddon } from '@xterm/addon-serialize';
import { unwatchAgentScreen, watchAgentScreen } from './agent-screen';

interface Offscreen { term: Terminal; serializer: SerializeAddon }

const screens = new Map<string, Offscreen>();
let stopFeed: (() => void) | null = null;

function feed(): void {
  if (stopFeed || typeof window === 'undefined' || !window.spalestudio?.onTerminalData) return;
  stopFeed = window.spalestudio.onTerminalData((id: string, data: string) => { screens.get(id)?.term.write(data); });
}

export function keepOffscreenScreen(sessionId: string, cols: number, rows: number, scrollback = 500): void {
  if (screens.has(sessionId)) return;
  const term = new Terminal({ cols, rows, scrollback, allowProposedApi: true });
  const serializer = new SerializeAddon();
  term.loadAddon(serializer);
  screens.set(sessionId, { term, serializer });
  watchAgentScreen(sessionId, term);
  feed();
}

export function offscreenTerminal(sessionId: string): Terminal | undefined {
  return screens.get(sessionId)?.term;
}

export function offscreenSerializer(sessionId: string): SerializeAddon | undefined {
  return screens.get(sessionId)?.serializer;
}

export function forgetOffscreenScreen(sessionId: string): void {
  const screen = screens.get(sessionId);
  if (!screen) return;
  screens.delete(sessionId);
  unwatchAgentScreen(sessionId, screen.term);
  screen.term.dispose();
  if (!screens.size) { stopFeed?.(); stopFeed = null; }
}

export function offscreenScreenIds(): string[] {
  return [...screens.keys()];
}
