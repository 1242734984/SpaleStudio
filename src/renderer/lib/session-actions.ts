import { useTerminalStore } from '../stores/terminal-store';
import { useDockStore } from '../stores/dock-store';
import { createAgentSession, createTerminalSession } from './create-terminal-session';
import { cdCommandFor } from './shell-paths';
import { writeTerminal } from './terminal-input';
import { keptPermission, spacePermissionFor, spacePermissionLaunch } from './agent-launch-options';
import { useCliCapsStore } from '../stores/cli-caps-store';

export function renameSession(id: string, rawName: string): boolean {
  const name = rawName.trim();
  if (!name) return false;
  if (!useTerminalStore.getState().renameSession(id, name)) return false;
  const dock = useDockStore.getState();
  dock.updateTabName(`dock_agent_${id}`, name);
  dock.updateTabName(`dock_terminal_${id}`, name);
  return true;
}

export function cdSession(id: string, dir: string): boolean {
  const session = useTerminalStore.getState().sessions.find((s) => s.id === id);
  if (!session) return false;
  writeTerminal(id, `${cdCommandFor(session.shell, dir)}\r`);
  useTerminalStore.getState().setSessionCwd(id, dir);
  return true;
}

export async function restartSessionIn(id: string, dir: string, cli?: string, launch?: { args: string[]; env: Record<string, string>; permission?: 'edits' | 'auto' }): Promise<string> {
  const store = useTerminalStore.getState();
  const old = store.sessions.find((s) => s.id === id);
  if (!old) throw new Error('That terminal is gone');

  const visibleIndex = store.sessions.findIndex((s) => s.id === id);

  const created = old.type === 'agent'
    ? await createAgentSession({
      cwd: dir,
      name: old.name,
      cli: cli ?? old.cliId,
      ...(launch?.args.length ? { launchArgs: launch.args } : {}),
      ...(launch && Object.keys(launch.env).length ? { env: launch.env } : {}),
      agentAvatar: old.agentAvatar,
      agentId: old.agentId,
    })
    : await createTerminalSession({ cwd: dir, name: old.name, shell: old.shell });
  if (old.guiMode || old.chatDeck !== undefined) {
    useTerminalStore.getState().setChatDeck(old.chatDeck !== undefined ? { [created.id]: old.chatDeck } : {}, { [created.id]: !!old.guiMode });
  }

  useTerminalStore.getState().removeSession(id);

  const after = useTerminalStore.getState().sessions;
  const nowAt = after.findIndex((s) => s.id === created.id);
  if (nowAt !== -1 && visibleIndex !== -1 && nowAt !== visibleIndex) {
    useTerminalStore.getState().reorderSession(nowAt, Math.min(visibleIndex, after.length - 1));
  }

  if (old.autoAccept) useTerminalStore.getState().toggleAutoAccept(created.id);
  if (launch?.permission) useTerminalStore.setState((state) => ({ sessions: state.sessions.map((x) => (x.id === created.id ? { ...x, permission: launch.permission } : x)) }));
  useTerminalStore.getState().setActive(created.id);
  return created.id;
}

/**
 * Keeps the tile (its place, name and folder) and starts another agent CLI in it, with `launchArgs` (e.g. its model)
 * and the same approval mode the tile had, as far as that CLI has it.
 */
export async function switchSessionCli(id: string, cli: string, launchArgs: string[] = []): Promise<string> {
  const old = useTerminalStore.getState().sessions.find((s) => s.id === id);
  if (!old) throw new Error('That terminal is gone');
  if (old.type !== 'agent') throw new Error('Only an agent tile can switch its CLI');
  const level = spacePermissionFor(cli, keptPermission(old), useCliCapsStore.getState().caps[cli]?.permissionModes);
  const flags = spacePermissionLaunch(cli, level);
  return restartSessionIn(id, old.cwd, cli, {
    args: [...(flags?.args ?? []), ...launchArgs],
    env: flags?.env ?? {},
    ...(level === 'edits' || level === 'auto' ? { permission: level } : {}),
  });
}
