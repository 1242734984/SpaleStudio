import type { TerminalRuntimeSnapshot, TerminalSession } from '../../shared/types';
import { looksBusy, screenSaysWorking } from '../../shared/agent-clis';
import { useTerminalStore } from '../stores/terminal-store';
import { useAgentScreenStore } from './agent-screen';
import { permissionScreen } from './permission-context';
import { useSshLaunchStore } from './ssh-launch';
import { recentOutput, recentOutputAt, terminalArchiveId } from './terminal-io';
import { followTileConversation, observeTileTurnState } from './tile-conversation';

const NATIVE_FRESH_MS = 5_000;
const OUTPUT_FRESH_MS = 4_000;
const QUIET_END_MS = 3_500;

const nativeAt = new Map<string, number>();
const guessedAt = new Map<string, number>();

const archiveOf = (session: TerminalSession): string | undefined => terminalArchiveId(session.id) ?? session.archiveId;
const cliOf = (session: TerminalSession): string | undefined => useSshLaunchStore.getState().cliBySession[session.id] ?? session.cliId;
const toldNatively = (id: string, now: number): boolean => now - (nativeAt.get(id) ?? 0) < NATIVE_FRESH_MS;

function guess(session: TerminalSession, now: number): void {
  const archive = archiveOf(session);
  const cli = cliOf(session);
  if (!archive || !cli || useAgentScreenStore.getState().byId[session.id]?.turn) return;
  const outputAt = recentOutputAt(session.id);
  const flowing = session.isActive !== false && outputAt !== undefined && now - outputAt < OUTPUT_FRESH_MS;
  if (flowing && (looksBusy(cli, recentOutput(session.id).slice(-1500))
    || screenSaysWorking(permissionScreen(session.id) ?? recentOutput(session.id).slice(-8000)))) {
    guessedAt.set(session.id, now);
    observeTileTurnState(session.id, archive, cli, 'working', now, now);
    return;
  }
  const seen = guessedAt.get(session.id);
  if (seen === undefined || now - seen < QUIET_END_MS) return;
  guessedAt.delete(session.id);
  observeTileTurnState(session.id, archive, cli, 'idle', now, now);
}

export function observeAgentTurns(snapshots: readonly TerminalRuntimeSnapshot[], now = Date.now()): void {
  const sessions = new Map(useTerminalStore.getState().sessions.map(session => [session.id, session]));
  for (const snapshot of snapshots) {
    const session = sessions.get(snapshot.id);
    if (!session) continue;
    const { turn, cliId } = snapshot;
    const archive = archiveOf(session);
    if (turn && cliId && archive && (!snapshot.archiveId || snapshot.archiveId === archive)) {
      nativeAt.set(session.id, now);
      guessedAt.delete(session.id);
      followTileConversation(session.id, archive, cliId, turn.conversation);
      observeTileTurnState(session.id, archive, cliId, turn.state, turn.at, now);
      continue;
    }
    guess(session, now);
  }
  for (const known of [nativeAt, guessedAt]) for (const id of [...known.keys()]) if (!sessions.has(id)) known.delete(id);
}

export function watchAgentScreenTurns(): () => void {
  return useAgentScreenStore.subscribe((state, before) => {
    if (state.byId === before.byId) return;
    const now = Date.now();
    for (const id of new Set([...Object.keys(state.byId), ...Object.keys(before.byId)])) {
      const said = state.byId[id];
      const had = before.byId[id];
      if (said?.turn === had?.turn && said?.turnAt === had?.turnAt) continue;
      if (toldNatively(id, now)) continue;
      const session = useTerminalStore.getState().sessions.find(one => one.id === id);
      const archive = session && archiveOf(session);
      const cli = said?.cli ?? had?.cli;
      if (session && archive && cli) observeTileTurnState(id, archive, cli, said?.turn ?? 'idle', now, now);
    }
  });
}
