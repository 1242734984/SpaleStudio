import type { TerminalSession } from '../../shared/types';
import { useTerminalStore } from '../stores/terminal-store';
import { useSwarmStore } from '../stores/swarm-store';
import { useAgentScreenStore, type ScreenMode } from './agent-screen';

// A tile comes back in the permission mode its agent was in when the app closed. That mode can be changed where
// the app does not see it: Shift+Tab in Claude Code's own terminal, or `/permissions`. So the mode the CLI shows on
// its screen (`lib/agent-screen.ts`) is the one the tile keeps: `autoAccept` for bypass, `permission` for auto and
// accept edits, neither for manual. The project saves those (`buildTerminalConfigs`) and a restore launches the
// agent with them (`App.tsx`); its saved SpaleSpace is told too, for when that Space is closed and opened again. Plan
// mode is a step on the way, not a mode a tile is kept in: the tile keeps the one it had before. A Swarm agent keeps
// its own mode in the Swarm (its permission chip), so its terminal is left alone.
// `modeRead` says that the mode was read from the screen, so that neither field then means manual. Without it nobody
// knows, and a conversation that is continued takes the mode Claude Code wrote down for it last (`withLastMode`).

type TileMode = Pick<TerminalSession, 'autoAccept' | 'permission' | 'modeRead'>;

/** The fields a tile keeps for a mode its agent shows, or null when they already say it (or for plan mode). */
export function tileModePatch(mode: ScreenMode | undefined, session: TileMode): TileMode | null {
  if (!mode || mode === 'plan') return null;
  const autoAccept = mode === 'skip';
  const permission = mode === 'auto' || mode === 'edits' ? mode : undefined;
  return session.modeRead && !!session.autoAccept === autoAccept && session.permission === permission
    ? null : { autoAccept, permission, modeRead: true };
}

/**
 * What a saved Claude Code tile is continued with. One whose mode was never read (its screen was not recognised, or
 * the app closed before) says nothing, which is not the same as manual: it takes the mode Claude Code last wrote into
 * that conversation. Claude Code does not take it up by itself: continued without a mode it starts in its default one.
 */
export async function withLastMode<T extends TileMode & { cliId?: string }>(saved: T, conversation: string | undefined,
  lastMode: ((id: string) => Promise<string | null>) | undefined = window.spalestudio.claudeLastMode): Promise<T> {
  if (saved.modeRead || saved.autoAccept || saved.permission || (saved.cliId ?? 'claude') !== 'claude' || !conversation || !lastMode) return saved;
  const mode = await lastMode(conversation).catch(() => null);
  if (mode === 'bypassPermissions') return { ...saved, autoAccept: true };
  if (mode === 'auto' || mode === 'acceptEdits') return { ...saved, permission: mode === 'auto' ? 'auto' : 'edits' };
  return saved;
}

function heldBySwarm(id: string): boolean {
  return Object.values(useSwarmStore.getState().swarms).some((swarm) => swarm.agents.some((agent) => agent.sessionId === id));
}

// An agent on another computer runs inside a terminal here: there the screen is what says it is Claude Code.
const runsClaude = (session: TerminalSession): boolean => session.type === 'agent'
  ? (session.cliId ?? 'claude') === 'claude' : !!(session.ssh || session.sshTyped);
const runOf = (session: TerminalSession): string => [runsClaude(session), session.runtimeNamedProcessId ?? ''].join(':');

/** Keeps a tile's saved mode the one its agent's screen shows. */
export function keepTileMode(id: string, mode: ScreenMode | undefined): void {
  const session = useTerminalStore.getState().sessions.find((row) => row.id === id);
  if (!session || !runsClaude(session) || heldBySwarm(id)) return;
  const patch = tileModePatch(mode, session);
  if (!patch) return;
  useTerminalStore.setState((state) => ({ sessions: state.sessions.map((row) => (row.id === id ? { ...row, ...patch } : row)) }));
}

const SPACE_SETTLE_MS = 600;
const spaceWrites = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Writes a tile's mode into its saved SpaleSpace. That record is otherwise written when the Space is made, so a
 * Space closed and opened again would start its agents in the mode it was made with. Shift+Tab passes through the
 * modes one by one: only the one it stays in is written.
 */
export function keepSpaceMode(id: string): void {
  clearTimeout(spaceWrites.get(id));
  spaceWrites.set(id, setTimeout(() => {
    spaceWrites.delete(id);
    const session = useTerminalStore.getState().sessions.find((row) => row.id === id);
    if (!session?.workspaceId || !session.historyKey || session.chatOwned || heldBySwarm(id)
      || (session.type !== 'agent' && !runsClaude(session))) return;
    void window.spalestudio.workspaceTerminalMode?.(session.workspaceId, session.historyKey,
      { autoAccept: !!session.autoAccept, permission: session.permission, ...(session.modeRead ? { modeRead: true } : {}) }).catch(() => undefined);
  }, SPACE_SETTLE_MS));
}

let started = false;
/** Starts keeping modes; once is enough, later calls do nothing. */
export function startTileModeMemory(): void {
  if (started) return;
  started = true;
  useAgentScreenStore.subscribe((state, before) => {
    if (state.byId === before.byId) return;
    for (const [id, seen] of Object.entries(state.byId)) {
      if (seen.cli === 'claude' && seen.mode && seen.mode !== before.byId[id]?.mode) keepTileMode(id, seen.mode);
    }
  });
  // A `claude` typed in a terminal shows its mode before the tile is known to run an agent, and what was kept for
  // the run before it is cleared then (lib/terminal-runtime-state.ts): the mode already read is taken again.
  useTerminalStore.subscribe((state, before) => {
    if (state.sessions === before.sessions) return;
    const was = new Map(before.sessions.map((row) => [row.id, row]));
    for (const row of state.sessions) {
      const old = was.get(row.id);
      if (old === row) continue;
      if (old && runOf(old) === runOf(row)) {
        if (!old.autoAccept !== !row.autoAccept || old.permission !== row.permission || !old.modeRead !== !row.modeRead) keepSpaceMode(row.id);
        continue;
      }
      const seen = useAgentScreenStore.getState().byId[row.id];
      if (seen?.cli !== 'claude' || !seen.mode) continue;
      keepTileMode(row.id, seen.mode);
      keepSpaceMode(row.id);
    }
  });
}
